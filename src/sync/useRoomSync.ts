/**
 * Ultra-Fast Hybrid Real-Time Dual-Device Sync Hook (~2.5 KB zero-dependency Cloud WSS + LAN WS):
 * 1. On private LAN / self-hosted domains: probes `/api/network-info` and uses local LAN WebSocket (`/ws`).
 * 2. On known static cloud hosts (GitHub Pages, Netlify, Vercel, Cloudflare Pages): skips local probe (0 ms delay)
 *    and connects directly to Cloud MQTT-over-WSS (HiveMQ primary, EMQX failover) via TinyMqttWsClient.
 * 3. Eliminates O(N²) join storms via targeted jittered hydration + strict normalizePatientState validation.
 * 4. Same-origin BroadcastChannel fallback for zero-latency multi-tab testing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PatientState, RoomRoster, ViewMode } from '../types/monitor';
import { normalizePatientState } from '../engine/normalizeState';
import { secureRandomCode } from '../engine/clinicalHelpers';
import { TinyMqttWsClient } from './tinyMqttWs';

export interface NetworkInfo {
  primaryIp: string;
  frontendPort: number;
  interfaces: { name: string; address: string }[];
}

export interface RemoteStateMeta {
  senderId: string;
  isHydration?: boolean;
}

export type SyncStatus = 'connecting' | 'connected' | 'local-only' | 'disconnected';
export type SyncTransport = 'lan-ws' | 'cloud-wss' | 'local-tab';

interface UseRoomSyncOptions {
  roomCode: string;
  role: ViewMode;
  writeKey?: string | null;
  getCurrentState?: () => PatientState;
  onRemoteState: (state: PatientState, transitionSec: number, reason: string, meta?: RemoteStateMeta) => void;
  onRemoteAction: (action: string, payload: unknown) => void;
}

const CLOUD_WSS_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
] as const;

const ALLOWED_ROLES = new Set<ViewMode>(['studio', 'monitor', 'ventilator', 'dual_icu', 'controller']);
const ROOM_TOPIC_PREFIX = 'alnas-vp-v1/room';

function isKnownStaticCloudHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return (
    h.endsWith('.github.io') ||
    h.endsWith('.netlify.app') ||
    h.endsWith('.vercel.app') ||
    h.endsWith('.pages.dev') ||
    h.endsWith('.surge.sh')
  );
}

export function generateRoomCode(): string {
  return secureRandomCode(4);
}

function getHydrationDelayMs(role: ViewMode): number {
  const jitter = Math.floor(Math.random() * 80);
  if (role === 'controller') return 30 + jitter;
  if (role === 'studio' || role === 'dual_icu' || role === 'ventilator') return 160 + jitter;
  return 340 + jitter; // Monitor answers as resilient fallback if no controller/studio is present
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
  writeKey = null,
  getCurrentState,
  onRemoteState,
  onRemoteAction,
}: UseRoomSyncOptions) {
  const skipLocalProbe = isKnownStaticCloudHost();
  const [status, setStatus] = useState<SyncStatus>('connecting');
  const [transport, setTransport] = useState<SyncTransport>(skipLocalProbe ? 'cloud-wss' : 'local-tab');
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
  const [backendChecked, setBackendChecked] = useState(skipLocalProbe);
  const [hasLanBackend, setHasLanBackend] = useState(false);

  const clientIdRef = useRef(`vp_${secureRandomCode(8, 'abcdefghijklmnopqrstuvwxyz0123456789')}`);
  const wsRef = useRef<WebSocket | null>(null);
  const mqttRef = useRef<TinyMqttWsClient | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const peersRef = useRef<Map<string, { role: ViewMode; lastSeen: number }>>(new Map());
  const pendingHydrationRepliesRef = useRef<Map<string, number>>(new Map());
  const receivedInitialSyncRef = useRef(false);

  const onRemoteStateRef = useRef(onRemoteState);
  const onRemoteActionRef = useRef(onRemoteAction);
  const getCurrentStateRef = useRef(getCurrentState);
  onRemoteStateRef.current = onRemoteState;
  onRemoteActionRef.current = onRemoteAction;
  getCurrentStateRef.current = getCurrentState;

  // 1. Probe /api/network-info on private LAN & self-hosted deployments (skipped on static cloud hosts)
  useEffect(() => {
    if (skipLocalProbe) return;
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
  }, [skipLocalProbe]);

  // 2. Connect active transport (BroadcastChannel + LAN /ws OR Cloud TinyMqttWsClient)
  useEffect(() => {
    if (!backendChecked) return;

    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let presenceTimer: number | null = null;
    const clientId = clientIdRef.current;
    peersRef.current.clear();
    receivedInitialSyncRef.current = false;
    for (const timerId of pendingHydrationRepliesRef.current.values()) {
      window.clearTimeout(timerId);
    }
    pendingHydrationRepliesRef.current.clear();
    setRoster(makeRoster(roomCode, role, peersRef.current));

    const acceptRemoteState = (
      candidate: unknown,
      transitionSec: number,
      reason: string,
      senderId: string,
      isHydration = false
    ) => {
      const normalized = normalizePatientState(candidate, getCurrentStateRef.current?.());
      if (!normalized) return;
      receivedInitialSyncRef.current = true;
      onRemoteStateRef.current(normalized, transitionSec, reason, { senderId, isHydration });
    };

    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(`vitalpulse-room-${roomCode}`);
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.senderId === clientId) return;
        if (msg.targetClientId && msg.targetClientId !== clientId) return;
        if (msg.type === 'state_update') {
          acceptRemoteState(
            msg.state,
            Number(msg.transitionSec) || 0,
            String(msg.reason || ''),
            String(msg.senderId || 'bc'),
            Boolean(msg.isHydration)
          );
        } else if (msg.type === 'action_event' && typeof msg.action === 'string') {
          onRemoteActionRef.current(msg.action.slice(0, 40), msg.payload);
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
              if (msg.needState && getCurrentStateRef.current) {
                // Role-prioritized jittered hydration prevents O(N²) join storms while keeping Monitor as fallback
                const existingTimer = pendingHydrationRepliesRef.current.get(senderId);
                if (existingTimer !== undefined) window.clearTimeout(existingTimer);
                const delayMs = getHydrationDelayMs(role);
                const tid = window.setTimeout(() => {
                  pendingHydrationRepliesRef.current.delete(senderId);
                  if (disposed || !client.connected || !getCurrentStateRef.current) return;
                  client.publish(
                    stateTopic,
                    JSON.stringify({
                      type: 'state_update',
                      senderId: clientId,
                      targetClientId: senderId,
                      isHydration: true,
                      role,
                      state: getCurrentStateRef.current(),
                      transitionSec: 0,
                      reason: 'Synced from active room',
                    })
                  );
                }, delayMs);
                pendingHydrationRepliesRef.current.set(senderId, tid);
              }
            }
            return;
          }

          if (topic === stateTopic && msg.type === 'state_update') {
            const targetClientId = typeof msg.targetClientId === 'string' ? msg.targetClientId : '';
            if (targetClientId) {
              // Another peer already hydrated targetClientId — cancel our queued reply!
              const pending = pendingHydrationRepliesRef.current.get(targetClientId);
              if (pending !== undefined) {
                window.clearTimeout(pending);
                pendingHydrationRepliesRef.current.delete(targetClientId);
              }
              // Ignore targeted hydrations meant for a different client, or duplicate hydrations once synced
              if (targetClientId !== clientId || receivedInitialSyncRef.current) {
                return;
              }
            }
            if (senderId) {
              peersRef.current.set(senderId, { role: senderRole, lastSeen: Date.now() });
              setRoster(makeRoster(roomCode, role, peersRef.current));
            }
            const tSec =
              typeof msg.transitionSec === 'number' && Number.isFinite(msg.transitionSec)
                ? Math.max(0, Math.min(120, msg.transitionSec))
                : 0;
            const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 140) : '';
            acceptRemoteState(msg.state, tSec, reason, senderId || 'cloud', Boolean(msg.isHydration));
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
          ws.send(JSON.stringify({ type: 'join', roomCode, role, ...(writeKey ? { writeKey } : {}) }));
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
              if (msg.state) {
                acceptRemoteState(msg.state, 0, 'Synced from active room', 'lan-broker', true);
              }
            } else if (msg.type === 'roster' && msg.roster) {
              setRoster(msg.roster);
            } else if (msg.type === 'state_update') {
              acceptRemoteState(
                msg.state,
                Number(msg.transitionSec) || 0,
                String(msg.reason || ''),
                String(msg.senderId || 'lan-peer'),
                false
              );
            } else if (msg.type === 'action_event' && typeof msg.action === 'string') {
              onRemoteActionRef.current(msg.action.slice(0, 40), msg.payload);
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
      for (const timerId of pendingHydrationRepliesRef.current.values()) {
        window.clearTimeout(timerId);
      }
      pendingHydrationRepliesRef.current.clear();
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
  }, [backendChecked, hasLanBackend, roomCode, role, writeKey]);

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
        try {
          wsRef.current.send(JSON.stringify(payload));
          sentOverNetwork = true;
        } catch {
          // fallback below
        }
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
        try {
          wsRef.current.send(JSON.stringify(packet));
          sentOverNetwork = true;
        } catch {
          // fallback below
        }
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
      const keyParam = writeKey && targetMode === 'controller' ? `&key=${encodeURIComponent(writeKey)}` : '';
      return `${window.location.protocol}//${host}${portSuffix}${cleanPath}?mode=${targetMode}&room=${roomCode}${keyParam}`;
    },
    [networkInfo, roomCode, writeKey]
  );

  return useMemo(
    () => ({
      status,
      transport,
      roster,
      networkInfo,
      broadcastState,
      broadcastAction,
      buildPairUrl,
    }),
    [status, transport, roster, networkInfo, broadcastState, broadcastAction, buildPairUrl]
  );
}
