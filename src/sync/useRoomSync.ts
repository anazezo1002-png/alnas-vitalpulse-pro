/**
 * Real-Time Dual-Device Sync Hook (Wi-Fi / LAN / Hotspot WebSocket + Same-Origin BroadcastChannel).
 * Enables instant <15ms Monitor <-> Mobile Controller sync and 1-to-Many Classroom broadcast.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PatientState, RoomRoster, ViewMode } from '../types/monitor';

export interface NetworkInfo {
  primaryIp: string;
  frontendPort: number;
  interfaces: { name: string; address: string }[];
}

export type SyncStatus = 'connecting' | 'connected' | 'local-only' | 'disconnected';

interface UseRoomSyncOptions {
  roomCode: string;
  role: ViewMode;
  onRemoteState: (state: PatientState, transitionSec: number, reason: string) => void;
  onRemoteAction: (action: string, payload: unknown) => void;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function useRoomSync({
  roomCode,
  role,
  onRemoteState,
  onRemoteAction,
}: UseRoomSyncOptions) {
  const [status, setStatus] = useState<SyncStatus>('connecting');
  const [roster, setRoster] = useState<RoomRoster>({
    roomCode,
    total: 1,
    monitors: role === 'monitor' ? 1 : 0,
    controllers: role === 'controller' ? 1 : 0,
    studios: role === 'studio' ? 1 : 0,
  });
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const onRemoteStateRef = useRef(onRemoteState);
  const onRemoteActionRef = useRef(onRemoteAction);
  onRemoteStateRef.current = onRemoteState;
  onRemoteActionRef.current = onRemoteAction;

  // Fetch LAN Wi-Fi / Hotspot IP from local sync server so QR code points directly to phone-accessible IP
  useEffect(() => {
    let active = true;
    fetch('/api/network-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.ok) {
          setNetworkInfo({
            primaryIp: data.primaryIp,
            frontendPort: data.frontendPort,
            interfaces: data.interfaces || [],
          });
        }
      })
      .catch(() => {
        // Offline / static hosting fallback
      });
    return () => {
      active = false;
    };
  }, []);

  // Connect WebSocket + BroadcastChannel
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;

    // 1. Same-origin BroadcastChannel (zero-latency multi-tab fallback)
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(`vitalpulse-room-${roomCode}`);
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg) return;
        if (msg.type === 'state_update' && msg.state) {
          onRemoteStateRef.current(msg.state, msg.transitionSec || 0, msg.reason || '');
        } else if (msg.type === 'action_event' && msg.action) {
          onRemoteActionRef.current(msg.action, msg.payload);
        }
      };
      bcRef.current = bc;
    }

    // 2. Real LAN / Internet WebSocket connection
    let pingTimer: number | null = null;
    const connectWs = () => {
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
              if (msg.state) {
                onRemoteStateRef.current(msg.state, 0, 'Synced from active room');
              }
            } else if (msg.type === 'roster' && msg.roster) {
              setRoster(msg.roster);
            } else if (msg.type === 'state_update' && msg.state) {
              onRemoteStateRef.current(msg.state, msg.transitionSec || 0, msg.reason || '');
            } else if (msg.type === 'action_event' && msg.action) {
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
          reconnectTimer = window.setTimeout(connectWs, 2500);
        };
      } catch {
        setStatus('local-only');
      }
    };

    connectWs();

    return () => {
      disposed = true;
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (bcRef.current) {
        bcRef.current.close();
        bcRef.current = null;
      }
    };
  }, [roomCode, role]);

  const broadcastState = useCallback(
    (state: PatientState, transitionSec = 0, reason = '') => {
      const payload = {
        type: 'state_update',
        roomCode,
        state,
        transitionSec,
        reason,
      };
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(payload));
      }
      // Only push via BroadcastChannel if WS is NOT connected (prevents duplicate echoes on same machine)
      if ((!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) && bcRef.current) {
        bcRef.current.postMessage(payload);
      }
    },
    [roomCode]
  );

  const broadcastAction = useCallback(
    (action: string, payloadData?: unknown) => {
      const packet = {
        type: 'action_event',
        roomCode,
        action,
        payload: payloadData ?? null,
      };
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(packet));
      }
      if ((!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) && bcRef.current) {
        bcRef.current.postMessage(packet);
      }
    },
    [roomCode]
  );

  const buildPairUrl = useCallback(
    (targetMode: ViewMode) => {
      const currentHost = window.location.hostname;
      const isLocalhost = currentHost === 'localhost' || currentHost === '127.0.0.1';
      const host = isLocalhost && networkInfo?.primaryIp ? networkInfo.primaryIp : currentHost;
      // Only infer local server port when running on localhost; cloud HTTPS/HTTP domains omit default port 443/80.
      const port = isLocalhost
        ? window.location.port || (networkInfo ? String(networkInfo.frontendPort) : '')
        : window.location.port;
      const portSuffix = port && port !== '80' && port !== '443' ? `:${port}` : '';
      return `${window.location.protocol}//${host}${portSuffix}/?mode=${targetMode}&room=${roomCode}`;
    },
    [networkInfo, roomCode]
  );

  return {
    status,
    roster,
    networkInfo,
    broadcastState,
    broadcastAction,
    buildPairUrl,
  };
}
