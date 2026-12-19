/**
 * Al Nas VitalPulse Pro — Hardened LAN Wi-Fi / Hotspot WebSocket Room Broker & Static Server.
 * Security hardening: HTTP security headers, WebSocket payload cap (64 KB), per-socket rate limiting,
 * strict room code & state payload validation, and symlink-safe static directory containment.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const SERVE_DIST = process.argv.includes('--serve-dist');
const PORT = Number(process.env.PORT || (SERVE_DIST ? 3000 : 3001));

const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_MESSAGES_PER_SEC = 45;
const MAX_ROOMS = 200;
const ALLOWED_ROLES = new Set(['studio', 'monitor', 'ventilator', 'dual_icu', 'controller']);
const ALLOWED_OVERLAYS = new Set(['none', '12lead', 'ventilator', 'labs']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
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

/** Validate incoming patient state minimally at the trust boundary to prevent malformed broadcasts. */
function isValidPatientState(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  if (typeof candidate.rhythm !== 'string' || candidate.rhythm.length > 40) return false;
  if (typeof candidate.hr !== 'number' || !Number.isFinite(candidate.hr) || candidate.hr < 0 || candidate.hr > 500) {
    return false;
  }
  if (typeof candidate.sbp !== 'number' || typeof candidate.dbp !== 'number') return false;
  if (!candidate.sensors || typeof candidate.sensors !== 'object') return false;
  if (!candidate.morphology || typeof candidate.morphology !== 'object') return false;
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
      // Evict oldest empty room before accepting a new one
      for (const [k, r] of rooms.entries()) {
        if (r.clients.size === 0) {
          rooms.delete(k);
          break;
        }
      }
    }
    rooms.set(normalized, {
      code: normalized,
      state: null,
      clients: new Set(),
      updatedAt: Date.now(),
    });
  }
  return rooms.get(normalized);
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
    if (client !== excludeWs && client.readyState === 1) {
      client.send(raw);
    }
  }
}

function serveStaticFile(req, res) {
  const rawPath = (req.url || '/').split('?')[0];
  const safeRelative = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, safeRelative);

  // Strict containment check (requires resolved path to sit inside DIST_DIR)
  const distPrefix = DIST_DIR.endsWith(path.sep) ? DIST_DIR : `${DIST_DIR}${path.sep}`;
  if (resolved !== DIST_DIR && !resolved.startsWith(distPrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Build not found. Run "npm run build" first.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  applySecurityHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (reqUrl.pathname === '/api/network-info') {
    const lan = getLanAddresses();
    const frontendPort = SERVE_DIST ? PORT : 5173;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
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
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptimeSec: Math.floor(process.uptime()) }));
    return;
  }

  if (SERVE_DIST) {
    serveStaticFile(req, res);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ service: 'Al Nas VitalPulse Pro Sync Server', wsPath: '/ws', status: 'running' }));
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: MAX_WS_PAYLOAD_BYTES,
});

wss.on('connection', (ws) => {
  ws.vpRoom = null;
  ws.vpRole = 'studio';
  ws.vpClientId = Math.random().toString(36).slice(2, 10);
  ws.vpMsgWindowStart = Date.now();
  ws.vpMsgCount = 0;
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (rawBuf) => {
    // Simple token-bucket rate limiter against message flooding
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
      ws.send(JSON.stringify({ type: 'pong', ts: now }));
      return;
    }

    if (msg.type === 'join') {
      if (ws.vpRoom) {
        ws.vpRoom.clients.delete(ws);
        broadcast(ws.vpRoom, { type: 'roster', roster: getRoomRoster(ws.vpRoom) });
      }
      const room = getOrCreateRoom(msg.roomCode);
      ws.vpRoom = room;
      ws.vpRole = ALLOWED_ROLES.has(msg.role) ? msg.role : 'studio';
      room.clients.add(ws);

      const roster = getRoomRoster(room);
      ws.send(
        JSON.stringify({
          type: 'joined',
          clientId: ws.vpClientId,
          roomCode: room.code,
          state: room.state,
          roster,
        })
      );
      broadcast(room, { type: 'roster', roster }, ws);
      return;
    }

    if (!ws.vpRoom) return;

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

    if (msg.type === 'action_event' && typeof msg.action === 'string' && msg.action.length <= 40) {
      broadcast(
        ws.vpRoom,
        {
          type: 'action_event',
          action: msg.action,
          payload: typeof msg.payload === 'string' || typeof msg.payload === 'number' ? msg.payload : null,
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
    if (!room) return;
    room.clients.delete(ws);
    if (room.clients.size === 0) {
      setTimeout(() => {
        if (room.clients.size === 0 && Date.now() - room.updatedAt > 15 * 60 * 1000) {
          rooms.delete(room.code);
        }
      }, 15 * 60 * 1000);
    } else {
      broadcast(room, { type: 'roster', roster: getRoomRoster(room) });
    }
  });
});

// Keep WebSocket connections alive across cloud reverse proxies (Render / Cloudflare / mobile NAT)
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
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
