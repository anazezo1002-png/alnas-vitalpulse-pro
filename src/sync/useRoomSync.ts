/**
 * Ultra-Fast Hybrid Real-Time Dual-Device Sync Hook (~2.5 KB zero-dependency Cloud WSS + LAN WS):
 * 1. On localhost / private LAN IPs: probes `/api/network-info` and uses local LAN WebSocket (`/ws`) — 100% offline capable.
 * 2. On public cloud domains (GitHub Pages, etc.): skips local probe immediately (0 ms delay) and connects directly
 *    to Cloud MQTT-over-WSS (HiveMQ primary ~1s, EMQX failover) via TinyMqttWsClient.
 * 3. Same-origin BroadcastChannel fallback for zero-latency multi-tab testing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PatientState, RoomRoster, ViewMode } from '../types/monitor';
import { TinyMqttWsClient } from './tinyMqttWs';

export interface NetworkInfo {
  primaryIp: string;
  frontendPort: number;
  interfaces: { name: string; address: string }[];
}

export type SyncStatus = 'connecting' | 'connected' | 'local-only' | 'disconnected';
export type SyncTransport = 'lan-ws' | 'cloud-wss' | 'local-tab';

interface UseRoomSyncOptions {
  roomCode: string;
  role: ViewMode;
  getCurrentState?: () => PatientState;
  onRemoteState: (state: PatientState, transitionSec: number, reason: string) => void;
  onRemoteAction: (action: string, payload: unknown) => void;
}

// HiveMQ Europe cluster is fastest (~1s) and most reliable; EMQX serves as automatic failover.
const CLOUD_WSS_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
] as const;

const ALLOWED_OVERLAYS = new Set(['none', '12lead', 'ventilator', 'labs']);
const ALLOWED_ROLES = new Set<ViewMode>(['studio', 'monitor', 'ventilator', 'dual_icu', 'controller']);
const ROOM_TOPIC_PREFIX = 'alnas-vp-v1/room';

function isPrivateNetworkHost(): boolean {
  if (typeof window === 'undefined') return true;
  const h = window.location.hostname;
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    /^192\.168\./.test(h) ||
    /^10\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/** Validate incoming remote PatientState at the trust boundary before applying to local UI. */
function isSafeRemoteState(candidate: unknown): candidate is PatientState {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const s = candidate as Record<string, unknown>;
  if (typeof s.rhythm !== 'string' || s.rhythm.length === 0 || s.rhythm.length > 40) return false;
  if (typeof s.hr !== 'number' || !Number.isFinite(s.hr) || s.hr < 0 || s.hr > 500) return false;
  if (typeof s.sbp !== 'number' || !Number.isFinite(s.sbp) || typeof s.dbp !== 'number' || !Number.isFinite(s.dbp)) {
    return false;
  }
  if (!s.sensors || typeof s.sensors !== 'object') return false;
  if (!s.morphology || typeof s.morphology !== 'object') return false;
  if (s.remoteOverlay !== undefined && (typeof s.remoteOverlay !== 'string' || !ALLOWED_OVERLAYS.has(s.remoteOverlay))) {
    return false;
  }
  if (s.remoteCue !== undefined && (typeof s.remoteCue !== 'string' || s.remoteCue.length > 200)) {
    return false;
  }
  return true;
}

function makeRoster(
  roomCode: string,
  selfRole: ViewMode,
  peers: Map<string, { role: ViewMode; lastSeen: number }>
): RoomRoster {
  let monitors = selfRole === 'monitor' ? 1 : 0;
  let controllers = selfRole === 'controller' ? 1 : 0;
  let studios = selfRole === 'studio' ? 1 : 0;
  let ventilators = selfRole === 'ventilator' ? 1 : 0;
  let dualIcus = selfRole === 'dual_icu' ? 1 : 0;
  const now = Date.now();
  for (const [id, info] of peers.entries()) {
    if (now - info.lastSeen > 26_000) {
      peers.delete(id);
      continue;
    }
    if (info.role === 'monitor') monitors += 1;
    else if (info.role === 'controller') controllers += 1;
    else if (info.role === 'ventilator') ventilators += 1;
    else if (info.role === 'dual_icu') dualIcus += 1;
    else studios += 1;
  }
  return {
    roomCode,
    total: monitors + controllers + studios + ventilators + dualIcus,
    monitors,
    controllers,
    studios,
    ventilators,
    dualIcus,
  };
}

export function useRoomSync({
  roomCode,
  role,
  getCurrentState,
  onRemoteState,
  onRemoteAction,
}: UseRoomSyncOptions) {
  const isPrivate = isPrivateNetworkHost();
  const [status, setStatus] = useState<SyncStatus>('connecting');
  const [transport, setTransport] = useState<SyncTransport>(isPrivate ? 'local-tab' : 'cloud-wss');
  const [roster, setRoster] = useState<RoomRoster>({
    roomCode,
    total: 1,
    monitors: role === 'monitor' ? 1 : 0,
    controllers: role === 'controller' ? 1 : 0,
    studios: role === 'studio' ? 1 : 0,
    ventilators: role === 'ventilator' ? 1 : 0,
    dualIcus: role === 'dual_icu' ? 1 : 0,
  });
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  // Skip slow /api/network-info probe completely on public cloud hosts (0 ms startup delay!)
  const [backendChecked, setBackendChecked] = useState(!isPrivate);
  const [hasLanBackend, setHasLanBackend] = useState(false);

  const clientIdRef = useRef(`vp_${Math.random().toString(36).slice(2, 10)}`);
  const wsRef = useRef<WebSocket | null>(null);
  const mqttRef = useRef<TinyMqttWsClient | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const peersRef = useRef<Map<string, { role: ViewMode; lastSeen: number }>>(new Map());

  const onRemoteStateRef = useRef(onRemoteState);
  const onRemoteActionRef = useRef(onRemoteAction);
  const getCurrentStateRef = useRef(getCurrentState);
  onRemoteStateRef.current = onRemoteState;
  onRemoteActionRef.current = onRemoteAction;
  getCurrentStateRef.current = getCurrentState;

  // 1. Only probe /api/network-info on localhost / private LAN IPs
  useEffect(() => {
    if (!isPrivate) return;
    let active = true;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 1200);

    fetch('./api/network-info', { signal: ctrl.signal })
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        return r.ok && ct.includes('application/json') ? r.json() : null;
      })
      .then((data) => {
        if (!active) return;
        if (data?.ok) {
          setNetworkInfo({
            primaryIp: data.primaryIp,
            frontendPort: data.frontendPort,
            interfaces: data.interfaces || [],
          });
          setHasLanBackend(true);
        } else {
          setHasLanBackend(false);
        }
        setBackendChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setHasLanBackend(false);
        setBackendChecked(true);
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      active = false;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [isPrivate]);

  // 2. Connect active transport immediately (BroadcastChannel + LAN /ws OR Cloud TinyMqttWsClient)
  useEffect(() => {
    if (!backendChecked) return;

    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let presenceTimer: number | null = null;
    const clientId = clientIdRef.current;
    peersRef.current.clear();
    setRoster(makeRoster(roomCode, role, peersRef.current));

    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(`vitalpulse-room-${roomCode}`);
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.senderId === clientId) return;
        if (msg.type === 'state_update' && isSafeRemoteState(msg.state)) {
          onRemoteStateRef.current(msg.state, Number(msg.transitionSec) || 0, String(msg.reason || ''));
        } else if (msg.type === 'action_event' && typeof msg.action === 'string') {
          onRemoteActionRef.current(msg.action, msg.payload);
        }
      };
      bcRef.current = bc;
    }

    const connectCloudMqtt = (brokerIndex = 0) => {
      if (disposed) return;
      const brokerUrl = CLOUD_WSS_BROKERS[brokerIndex % CLOUD_WSS_BROKERS.length];
      const baseTopic = `${ROOM_TOPIC_PREFIX}/${roomCode}`;
      const stateTopic = `${baseTopic}/state`;
      const actionTopic = `${baseTopic}/action`;
      const presenceTopic = `${baseTopic}/presence`;

      setStatus('connecting');
      let openedOnce = false;
      let retryScheduled = false;

      const scheduleNext = (nextIdx: number, delayMs: number) => {
        if (disposed || retryScheduled) return;
        retryScheduled = true;
        if (presenceTimer !== null) {
          window.clearInterval(presenceTimer);
          presenceTimer = null;
        }
        setStatus('local-only');
        reconnectTimer = window.setTimeout(() => connectCloudMqtt(nextIdx), delayMs);
      };

      const client = new TinyMqttWsClient(brokerUrl, {
        clientId: `${clientId}_${Date.now().toString(36).slice(-4)}`,
        keepaliveSec: 25,
        connectTimeoutMs: 6000,
        will: {
          topic: presenceTopic,
          payload: JSON.stringify({ type: 'leave', senderId: clientId, role }),
        },
        onConnect: () => {
          if (disposed) return;
          openedOnce = true;
          const publishPresence = (needState = false) => {
            client.publish(
              presenceTopic,
              JSON.stringify({ type: 'presence', senderId: clientId, role, needState, ts: Date.now() })
            );
          };
          client.subscribe([stateTopic, actionTopic, presenceTopic], () => {
            if (disposed) return;
            setStatus('connected');
            setTransport('cloud-wss');
            publishPresence(true);
          });
          if (presenceTimer !== null) window.clearInterval(presenceTimer);
          presenceTimer = window.setInterval(() => {
            publishPresence(false);
            setRoster(makeRoster(roomCode, role, peersRef.current));
          }, 10_000);
        },
        onMessage: (topic, rawText) => {
          if (disposed || rawText.length > 64 * 1024) return;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(rawText);
          } catch {
            return;
          }
          if (!msg || typeof msg !== 'object' || msg.senderId === clientId) return;
          const senderId = typeof msg.senderId === 'string' ? msg.senderId.slice(0, 32) : '';
          const senderRole: ViewMode =
            typeof msg.role === 'string' && ALLOWED_ROLES.has(msg.role as ViewMode)
              ? (msg.role as ViewMode)
              : 'studio';

          if (topic === presenceTopic) {
            if (msg.type === 'leave' && senderId) {
              peersRef.current.delete(senderId);
              setRoster(makeRoster(roomCode, role, peersRef.current));
              return;
            }
            if (msg.type === 'presence' && senderId) {
              const isNewPeer = !peersRef.current.has(senderId);
              peersRef.current.set(senderId, { role: senderRole, lastSeen: Date.now() });
              setRoster(makeRoster(roomCode, role, peersRef.current));
              if (isNewPeer) {
                client.publish(
                  presenceTopic,
                  JSON.stringify({ type: 'presence', senderId: clientId, role, needState: false, ts: Date.now() })
                );
              }
              if (
                msg.needState &&
                (role === 'controller' || role === 'studio' || role === 'ventilator' || role === 'dual_icu') &&
                getCurrentStateRef.current
              ) {
                client.publish(
                  stateTopic,
                  JSON.stringify({
                    type: 'state_update',
                    senderId: clientId,
                    role,
                    state: getCurrentStateRef.current(),
                    transitionSec: 0,
                    reason: 'Synced from active room',
                  })
                );
              }
            }
            return;
          }

          if (topic === stateTopic && msg.type === 'state_update' && isSafeRemoteState(msg.state)) {
            if (senderId) {
              peersRef.current.set(senderId, { role: senderRole, lastSeen: Date.now() });
              setRoster(makeRoster(roomCode, role, peersRef.current));
            }
            const tSec =
              typeof msg.transitionSec === 'number' && Number.isFinite(msg.transitionSec)
                ? Math.max(0, Math.min(120, msg.transitionSec))
                : 0;
            const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 140) : '';
            onRemoteStateRef.current(msg.state, tSec, reason);
            return;
          }

          if (topic === actionTopic && msg.type === 'action_event' && typeof msg.action === 'string') {
            onRemoteActionRef.current(msg.action.slice(0, 40), msg.payload ?? null);
          }
        },
        onError: () => {
          if (!openedOnce) {
            scheduleNext(brokerIndex + 1, 300);
          }
        },
        onClose: () => {
          mqttRef.current = null;
          scheduleNext(openedOnce ? brokerIndex : brokerIndex + 1, openedOnce ? 2000 : 400);
        },
      });
      mqttRef.current = client;
    };

    const connectLanWs = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws`;
      setStatus('connecting');

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) return;
          setStatus('connected');
          setTransport('lan-ws');
          ws.send(JSON.stringify({ type: 'join', roomCode, role }));
          if (pingTimer !== null) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 25_000);
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'joined') {
              if (msg.roster) setRoster(msg.roster);
              if (isSafeRemoteState(msg.state)) {
                onRemoteStateRef.current(msg.state, 0, 'Synced from active room');
              }
            } else if (msg.type === 'roster' && msg.roster) {
              setRoster(msg.roster);
            } else if (msg.type === 'state_update' && isSafeRemoteState(msg.state)) {
              onRemoteStateRef.current(msg.state, Number(msg.transitionSec) || 0, String(msg.reason || ''));
            } else if (msg.type === 'action_event' && typeof msg.action === 'string') {
              onRemoteActionRef.current(msg.action, msg.payload);
            }
          } catch {
            // Ignore malformed packets
          }
        };

        ws.onerror = () => {
          if (!disposed) setStatus('local-only');
        };

        ws.onclose = () => {
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (disposed) return;
          wsRef.current = null;
          setStatus('local-only');
          reconnectTimer = window.setTimeout(connectLanWs, 2500);
        };
      } catch {
        setStatus('local-only');
      }
    };

    if (hasLanBackend) {
      connectLanWs();
    } else {
      connectCloudMqtt(0);
    }

    return () => {
      disposed = true;
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (presenceTimer !== null) window.clearInterval(presenceTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (mqttRef.current) {
        if (mqttRef.current.connected) {
          mqttRef.current.publish(
            `${ROOM_TOPIC_PREFIX}/${roomCode}/presence`,
            JSON.stringify({ type: 'leave', senderId: clientId, role })
          );
        }
        mqttRef.current.close();
        mqttRef.current = null;
      }
      if (bcRef.current) {
        bcRef.current.close();
        bcRef.current = null;
      }
    };
  }, [backendChecked, hasLanBackend, roomCode, role]);

  const broadcastState = useCallback(
    (state: PatientState, transitionSec = 0, reason = '') => {
      const payload = {
        type: 'state_update',
        senderId: clientIdRef.current,
        role,
        roomCode,
        state,
        transitionSec,
        reason,
      };
      let sentOverNetwork = false;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(payload));
        sentOverNetwork = true;
      } else if (mqttRef.current && mqttRef.current.connected) {
        mqttRef.current.publish(`${ROOM_TOPIC_PREFIX}/${roomCode}/state`, JSON.stringify(payload));
        sentOverNetwork = true;
      }
      if (!sentOverNetwork && bcRef.current) {
        bcRef.current.postMessage(payload);
      }
    },
    [role, roomCode]
  );

  const broadcastAction = useCallback(
    (action: string, payloadData?: unknown) => {
      const packet = {
        type: 'action_event',
        senderId: clientIdRef.current,
        role,
        roomCode,
        action,
        payload: payloadData ?? null,
      };
      let sentOverNetwork = false;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(packet));
        sentOverNetwork = true;
      } else if (mqttRef.current && mqttRef.current.connected) {
        mqttRef.current.publish(`${ROOM_TOPIC_PREFIX}/${roomCode}/action`, JSON.stringify(packet));
        sentOverNetwork = true;
      }
      if (!sentOverNetwork && bcRef.current) {
        bcRef.current.postMessage(packet);
      }
    },
    [role, roomCode]
  );

  const buildPairUrl = useCallback(
    (targetMode: ViewMode) => {
      const currentHost = window.location.hostname;
      const isLocalhost = currentHost === 'localhost' || currentHost === '127.0.0.1';
      const host = isLocalhost && networkInfo?.primaryIp ? networkInfo.primaryIp : currentHost;
      const port = isLocalhost
        ? window.location.port || (networkInfo ? String(networkInfo.frontendPort) : '')
        : window.location.port;
      const portSuffix = port && port !== '80' && port !== '443' ? `:${port}` : '';
      const rawPath = window.location.pathname.replace(/\/index\.html$/i, '');
      const cleanPath = rawPath.endsWith('/') ? rawPath : `${rawPath}/`;
      return `${window.location.protocol}//${host}${portSuffix}${cleanPath}?mode=${targetMode}&room=${roomCode}`;
    },
    [networkInfo, roomCode]
  );

  return {
    status,
    transport,
    roster,
    networkInfo,
    broadcastState,
    broadcastAction,
    buildPairUrl,
  };
}
