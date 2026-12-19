/**
 * Al Nas VitalPulse Pro — Hardened LAN Wi-Fi / Hotspot WebSocket Room Broker & Static Server.
 * Security hardening: HTTP security headers, Cache-Control, WebSocket Origin validation,
 * 64 KB payload cap, per-socket rate limiting, backpressure protection, optional instructor writeKey,
 * strict room cap & race-free cleanup, and symlink-safe static directory containment.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const SERVE_DIST = process.argv.includes('--serve-dist');
const PORT = Number(process.env.PORT || (SERVE_DIST ? 3000 : 3001));

const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_WS_BUFFERED_BYTES = 512 * 1024;
const MAX_MESSAGES_PER_SEC = 45;
const MAX_ROOMS = 200;
const ROOM_IDLE_TTL_MS = 15 * 60 * 1000;
const ALLOWED_ROLES = new Set(['studio', 'monitor', 'ventilator', 'dual_icu', 'controller']);
const ALLOWED_OVERLAYS = new Set(['none', '12lead', 'ventilator', 'labs']);
const EXTRA_ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const ASSET_EXTS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.map',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff2',
  '.json',
  '.webmanifest',
]);

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function isPrivateIpAddress(rawAddr) {
  if (!rawAddr) return false;
  const addr = rawAddr.replace(/^::ffff:/, '');
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === 'localhost' ||
    /^192\.168\./.test(addr) ||
    /^10\./.test(addr) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(addr) ||
    /^fe80:/i.test(addr)
  );
}

function isAllowedWsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser native/CLI WS clients
  if (EXTRA_ALLOWED_ORIGINS.has(origin)) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const reqHost = String(req.headers.host || '').toLowerCase();
  if (reqHost && parsed.host.toLowerCase() === reqHost) return true;
  if (isPrivateIpAddress(parsed.hostname)) return true;
  return false;
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const [ifaceName, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      const isV4 = net.family === 'IPv4' || net.family === 4;
      if (isV4 && !net.internal) {
        const lower = ifaceName.toLowerCase();
        const priority =
          lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan')
            ? 1
            : lower.includes('hotspot') || lower.includes('local area')
            ? 2
            : lower.includes('vethernet') || lower.includes('wsl') || lower.includes('docker') || lower.includes('vmware')
            ? 9
            : 3;
        addresses.push({ name: ifaceName, address: net.address, priority });
      }
    }
  }
  addresses.sort((a, b) => a.priority - b.priority);
  return addresses;
}

function safeWsSend(ws, data) {
  if (!ws || ws.readyState !== 1) return false;
  if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return false;
  try {
    ws.send(typeof data === 'string' ? data : JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Validate incoming patient state strictly at the trust boundary to prevent malformed broadcasts. */
function isValidPatientState(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  if (typeof candidate.rhythm !== 'string' || candidate.rhythm.length === 0 || candidate.rhythm.length > 40) return false;
  if (typeof candidate.hr !== 'number' || !Number.isFinite(candidate.hr) || candidate.hr < 0 || candidate.hr > 500) {
    return false;
  }
  if (
    typeof candidate.sbp !== 'number' ||
    !Number.isFinite(candidate.sbp) ||
    candidate.sbp < 0 ||
    candidate.sbp > 350 ||
    typeof candidate.dbp !== 'number' ||
    !Number.isFinite(candidate.dbp) ||
    candidate.dbp < 0 ||
    candidate.dbp > 250
  ) {
    return false;
  }
  if (!candidate.sensors || typeof candidate.sensors !== 'object' || Array.isArray(candidate.sensors)) return false;
  if (!candidate.morphology || typeof candidate.morphology !== 'object' || Array.isArray(candidate.morphology)) return false;
  if (candidate.remoteOverlay !== undefined && !ALLOWED_OVERLAYS.has(candidate.remoteOverlay)) return false;
  if (candidate.remoteCue !== undefined && (typeof candidate.remoteCue !== 'string' || candidate.remoteCue.length > 200)) {
    return false;
  }
  return true;
}

const rooms = new Map();

function getOrCreateRoom(code) {
  const normalized =
    String(code || 'ALNAS')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'ALNAS';

  if (!rooms.has(normalized)) {
    if (rooms.size >= MAX_ROOMS) {
      for (const [k, r] of rooms.entries()) {
        if (r.clients.size === 0) {
          if (r.cleanupTimer) clearTimeout(r.cleanupTimer);
          rooms.delete(k);
          if (rooms.size < MAX_ROOMS) break;
        }
      }
      if (rooms.size >= MAX_ROOMS) {
        return null;
      }
    }
    rooms.set(normalized, {
      code: normalized,
      state: null,
      clients: new Set(),
      updatedAt: Date.now(),
      cleanupTimer: null,
      writeKey: null,
    });
  }
  const room = rooms.get(normalized);
  if (room && room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  return room;
}

function getRoomRoster(room) {
  let monitors = 0;
  let controllers = 0;
  let studios = 0;
  let ventilators = 0;
  let dualIcus = 0;
  for (const client of room.clients) {
    if (client.readyState !== 1) continue;
    if (client.vpRole === 'monitor') monitors += 1;
    else if (client.vpRole === 'controller') controllers += 1;
    else if (client.vpRole === 'ventilator') ventilators += 1;
    else if (client.vpRole === 'dual_icu') dualIcus += 1;
    else studios += 1;
  }
  return {
    roomCode: room.code,
    total: monitors + controllers + studios + ventilators + dualIcus,
    monitors,
    controllers,
    studios,
    ventilators,
    dualIcus,
  };
}

function broadcast(room, payload, excludeWs = null) {
  const raw = JSON.stringify(payload);
  for (const client of room.clients) {
    if (client !== excludeWs) {
      safeWsSend(client, raw);
    }
  }
}

function serveStaticFile(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname || '/');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  if (decoded.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  let realDist;
  try {
    realDist = fs.realpathSync(DIST_DIR);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Build not found. Run "npm run build" first.');
    return;
  }

  const safeRelative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(realDist, safeRelative);
  const distPrefix = realDist.endsWith(path.sep) ? realDist : `${realDist}${path.sep}`;
  if (resolved !== realDist && !resolved.startsWith(distPrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const requestedExt = path.extname(safeRelative).toLowerCase();
  const isStaticAssetRequest = safeRelative.startsWith('assets/') || ASSET_EXTS.has(requestedExt);

  let filePath = resolved;
  const existsAsFile = (() => {
    try {
      return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  })();

  if (!existsAsFile) {
    if (isStaticAssetRequest) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('Asset not found');
      return;
    }
    filePath = path.join(realDist, 'index.html');
  }

  let realFilePath;
  try {
    realFilePath = fs.realpathSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Build not found. Run "npm run build" first.');
    return;
  }

  if (realFilePath !== realDist && !realFilePath.startsWith(distPrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const ext = path.extname(realFilePath).toLowerCase();
  const relServed = path.relative(realDist, realFilePath).replace(/\\/g, '/');
  const cacheControl = relServed.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache, must-revalidate';

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(realFilePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    if (!res.writableEnded) {
      res.end('Internal File Read Error');
    }
  });
  stream.pipe(res);
}

const server = http.createServer((req, res) => {
  applySecurityHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let reqUrl;
  try {
    reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (reqUrl.pathname === '/api/network-info') {
    const isPrivateCaller = isPrivateIpAddress(req.socket?.remoteAddress || '');
    const lan = isPrivateCaller ? getLanAddresses() : [];
    const frontendPort = SERVE_DIST ? PORT : 5173;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        ok: true,
        mode: SERVE_DIST ? 'production' : 'dev',
        serverPort: PORT,
        frontendPort,
        primaryIp: lan[0]?.address || '127.0.0.1',
        interfaces: lan,
        activeRooms: rooms.size,
      })
    );
    return;
  }

  if (reqUrl.pathname === '/api/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptimeSec: Math.floor(process.uptime()) }));
    return;
  }

  if (SERVE_DIST) {
    serveStaticFile(req, res, reqUrl.pathname);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ service: 'Al Nas VitalPulse Pro Sync Server', wsPath: '/ws', status: 'running' }));
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: MAX_WS_PAYLOAD_BYTES,
  verifyClient: ({ req }, done) => {
    if (!isAllowedWsOrigin(req)) {
      done(false, 403, 'Origin not allowed');
      return;
    }
    done(true);
  },
});

wss.on('connection', (ws) => {
  ws.vpRoom = null;
  ws.vpRole = 'studio';
  ws.vpWriteKey = null;
  ws.vpClientId = crypto.randomBytes(6).toString('hex');
  ws.vpMsgWindowStart = Date.now();
  ws.vpMsgCount = 0;
  ws.isAlive = true;

  ws.on('error', () => {
    try {
      ws.terminate();
    } catch {
      // ignore
    }
  });

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (rawBuf) => {
    const now = Date.now();
    if (now - ws.vpMsgWindowStart >= 1000) {
      ws.vpMsgWindowStart = now;
      ws.vpMsgCount = 0;
    }
    ws.vpMsgCount += 1;
    if (ws.vpMsgCount > MAX_MESSAGES_PER_SEC) return;

    let msg;
    try {
      msg = JSON.parse(rawBuf.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      safeWsSend(ws, { type: 'pong', ts: now });
      return;
    }

    if (msg.type === 'join') {
      if (ws.vpRoom) {
        ws.vpRoom.clients.delete(ws);
        broadcast(ws.vpRoom, { type: 'roster', roster: getRoomRoster(ws.vpRoom) });
      }
      const room = getOrCreateRoom(msg.roomCode);
      if (!room) {
        safeWsSend(ws, { type: 'error', code: 'ROOM_CAPACITY', message: 'Maximum active room capacity reached.' });
        return;
      }
      const cleanWriteKey =
        typeof msg.writeKey === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(msg.writeKey) ? msg.writeKey : null;
      if (cleanWriteKey && !room.writeKey && room.clients.size === 0) {
        room.writeKey = cleanWriteKey;
      }

      ws.vpRoom = room;
      ws.vpRole = ALLOWED_ROLES.has(msg.role) ? msg.role : 'studio';
      ws.vpWriteKey = cleanWriteKey;
      room.clients.add(ws);
      room.updatedAt = now;

      const roster = getRoomRoster(room);
      safeWsSend(ws, {
        type: 'joined',
        clientId: ws.vpClientId,
        roomCode: room.code,
        state: room.state,
        roster,
      });
      broadcast(room, { type: 'roster', roster }, ws);
      return;
    }

    if (!ws.vpRoom) return;

    const authorizedToWrite = !ws.vpRoom.writeKey || ws.vpWriteKey === ws.vpRoom.writeKey;
    if (!authorizedToWrite) return;

    if (msg.type === 'state_update' && isValidPatientState(msg.state)) {
      const transitionSec =
        typeof msg.transitionSec === 'number' && Number.isFinite(msg.transitionSec)
          ? Math.max(0, Math.min(120, msg.transitionSec))
          : 0;
      const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 140) : '';

      ws.vpRoom.state = msg.state;
      ws.vpRoom.updatedAt = now;
      broadcast(
        ws.vpRoom,
        {
          type: 'state_update',
          state: msg.state,
          transitionSec,
          senderId: ws.vpClientId,
          senderRole: ws.vpRole,
          reason,
        },
        ws
      );
      return;
    }

    if (msg.type === 'action_event' && typeof msg.action === 'string' && msg.action.length > 0 && msg.action.length <= 40) {
      let safePayload = null;
      if (typeof msg.payload === 'number' && Number.isFinite(msg.payload)) {
        safePayload = msg.payload;
      } else if (typeof msg.payload === 'string') {
        safePayload = msg.payload.slice(0, 200);
      }
      broadcast(
        ws.vpRoom,
        {
          type: 'action_event',
          action: msg.action,
          payload: safePayload,
          senderId: ws.vpClientId,
          senderRole: ws.vpRole,
        },
        ws
      );
      return;
    }
  });

  ws.on('close', () => {
    const room = ws.vpRoom;
    ws.vpRoom = null;
    if (!room) return;
    room.clients.delete(ws);
    if (room.clients.size === 0) {
      if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
      room.cleanupTimer = setTimeout(() => {
        if (rooms.get(room.code) === room && room.clients.size === 0 && Date.now() - room.updatedAt >= ROOM_IDLE_TTL_MS - 1000) {
          rooms.delete(room.code);
        }
      }, ROOM_IDLE_TTL_MS);
    } else {
      broadcast(room, { type: 'roster', roster: getRoomRoster(room) });
    }
  });
});

// Keep WebSocket connections alive across cloud reverse proxies (Render / Cloudflare / mobile NAT)
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      // ignore
    }
  }
}, 25_000);

wss.on('close', () => {
  clearInterval(heartbeatTimer);
});

server.listen(PORT, '0.0.0.0', () => {
  const lan = getLanAddresses();
  const primaryIp = lan[0]?.address || '127.0.0.1';
  console.log(`\n[Al Nas VitalPulse Pro Sync Server] Running on http://0.0.0.0:${PORT}`);
  console.log(`  Local:   http://localhost:${PORT}`);
  console.log(`  Wi-Fi:   http://${primaryIp}:${SERVE_DIST ? PORT : 5173}`);
  console.log(`  WS Path: ws://${primaryIp}:${PORT}/ws\n`);
});
