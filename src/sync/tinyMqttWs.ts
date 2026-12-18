/**
 * Tiny Zero-Dependency MQTT 3.1.1 over WebSocket Client (~2.5 KB vs 353 KB mqtt.js).
 * Implements CONNECT (with Last Will), CONNACK, SUBSCRIBE, SUBACK, PUBLISH (QoS 0, multi-byte varint),
 * PINGREQ/PINGRESP keepalive, and clean DISCONNECT over standard browser WebSocket('wss://...', 'mqtt').
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface TinyMqttOptions {
  clientId: string;
  keepaliveSec?: number;
  connectTimeoutMs?: number;
  will?: { topic: string; payload: string };
  onConnect?: () => void;
  onMessage?: (topic: string, payload: string) => void;
  onClose?: () => void;
  onError?: (err: Error) => void;
}

function encodeVarint(len: number): number[] {
  const out: number[] = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return out;
}

function encodeString(str: string): Uint8Array {
  const bytes = encoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildPacket(headerByte: number, body: Uint8Array): Uint8Array {
  const rem = encodeVarint(body.length);
  const out = new Uint8Array(1 + rem.length + body.length);
  out[0] = headerByte;
  for (let i = 0; i < rem.length; i++) out[1 + i] = rem[i];
  out.set(body, 1 + rem.length);
  return out;
}

export class TinyMqttWsClient {
  private ws: WebSocket | null = null;
  private rxBuf: Uint8Array = new Uint8Array(0);
  private nextPacketId = 1;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private subCallbacks = new Map<number, () => void>();
  public connected = false;
  private closed = false;

  constructor(private readonly url: string, private readonly opts: TinyMqttOptions) {
    this.open();
  }

  private open(): void {
    const timeoutMs = this.opts.connectTimeoutMs ?? 5500;
    const win = typeof window !== 'undefined' ? (window as unknown as { __vpPreWs?: { url: string; ws: WebSocket } }) : null;
    let ws: WebSocket;
    if (
      win?.__vpPreWs &&
      win.__vpPreWs.url === this.url &&
      (win.__vpPreWs.ws.readyState === WebSocket.CONNECTING || win.__vpPreWs.ws.readyState === WebSocket.OPEN)
    ) {
      ws = win.__vpPreWs.ws;
      win.__vpPreWs = undefined;
    } else {
      ws = new WebSocket(this.url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
    }
    this.ws = ws;

    this.connectTimer = setTimeout(() => {
      if (!this.connected && !this.closed) {
        this.opts.onError?.(new Error('MQTT connect timeout'));
        this.close();
      }
    }, timeoutMs);

    ws.onmessage = (ev) => {
      if (this.closed) return;
      const chunk =
        ev.data instanceof ArrayBuffer
          ? new Uint8Array(ev.data)
          : ev.data instanceof Uint8Array
          ? ev.data
          : null;
      if (!chunk) return;
      this.rxBuf = this.rxBuf.length === 0 ? chunk : concatBytes([this.rxBuf, chunk]);
      this.drainRx();
    };

    ws.onerror = () => {
      if (!this.closed) {
        this.opts.onError?.(new Error('WebSocket transport error'));
      }
    };

    ws.onclose = () => {
      const wasClosed = this.closed;
      this.cleanupTimers();
      this.connected = false;
      this.ws = null;
      if (!wasClosed) {
        this.opts.onClose?.();
      }
    };

    if (ws.readyState === WebSocket.OPEN) {
      this.sendConnect();
    } else {
      ws.onopen = () => {
        if (this.closed) {
          ws.close();
          return;
        }
        this.sendConnect();
      };
    }
  }

  private sendConnect(): void {
    const keepalive = this.opts.keepaliveSec ?? 25;
    const hasWill = Boolean(this.opts.will);
    const flags = hasWill ? 0x06 : 0x02; // Clean session (+ Will QoS 0)
    const protoHeader = new Uint8Array([
      0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
      0x04, // Level 4 (3.1.1)
      flags,
      (keepalive >> 8) & 0xff,
      keepalive & 0xff,
    ]);
    const parts: Uint8Array[] = [protoHeader, encodeString(this.opts.clientId)];
    if (this.opts.will) {
      parts.push(encodeString(this.opts.will.topic));
      parts.push(encodeString(this.opts.will.payload));
    }
    this.sendRaw(buildPacket(0x10, concatBytes(parts)));
  }

  public subscribe(topics: string[], onSubAck?: () => void): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const pid = this.nextPacketId++ & 0xffff || 1;
    if (onSubAck) this.subCallbacks.set(pid, onSubAck);

    const parts: Uint8Array[] = [new Uint8Array([(pid >> 8) & 0xff, pid & 0xff])];
    for (const t of topics) {
      parts.push(encodeString(t));
      parts.push(new Uint8Array([0x00])); // QoS 0
    }
    this.sendRaw(buildPacket(0x82, concatBytes(parts)));
  }

  public publish(topic: string, payload: string): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const topicBytes = encodeString(topic);
    const payloadBytes = encoder.encode(payload);
    this.sendRaw(buildPacket(0x30, concatBytes([topicBytes, payloadBytes])));
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.cleanupTimers();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(new Uint8Array([0xe0, 0x00])); // DISCONNECT
      } catch {
        // ignore
      }
    }
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.connected = false;
    this.ws = null;
    this.subCallbacks.clear();
  }

  private sendRaw(bytes: Uint8Array): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(bytes);
    }
  }

  private cleanupTimers(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private drainRx(): void {
    while (this.rxBuf.length >= 2) {
      const header = this.rxBuf[0];
      let mult = 1;
      let remLen = 0;
      let idx = 1;
      let done = false;

      while (idx < this.rxBuf.length && idx <= 4) {
        const b = this.rxBuf[idx++];
        remLen += (b & 0x7f) * mult;
        mult *= 128;
        if ((b & 0x80) === 0) {
          done = true;
          break;
        }
      }
      if (!done) return;

      const totalLen = idx + remLen;
      if (this.rxBuf.length < totalLen) return;

      const body = this.rxBuf.subarray(idx, totalLen);
      this.rxBuf = this.rxBuf.subarray(totalLen);

      const pktType = header >> 4;
      if (pktType === 2) {
        // CONNACK
        if (this.connectTimer !== null) {
          clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        const rc = body.length >= 2 ? body[1] : 1;
        if (rc === 0) {
          this.connected = true;
          const pingMs = Math.max(10_000, ((this.opts.keepaliveSec ?? 25) - 5) * 1000);
          this.pingTimer = setInterval(() => {
            this.sendRaw(new Uint8Array([0xc0, 0x00])); // PINGREQ
          }, pingMs);
          this.opts.onConnect?.();
        } else {
          this.opts.onError?.(new Error(`MQTT CONNACK refused (${rc})`));
          this.close();
        }
      } else if (pktType === 9 && body.length >= 2) {
        // SUBACK
        const pid = (body[0] << 8) | body[1];
        const cb = this.subCallbacks.get(pid);
        if (cb) {
          this.subCallbacks.delete(pid);
          cb();
        }
      } else if (pktType === 3 && body.length >= 2) {
        // PUBLISH
        const topicLen = (body[0] << 8) | body[1];
        const qos = (header >> 1) & 0x03;
        const topicEnd = 2 + topicLen;
        if (topicEnd > body.length) continue;
        const topic = decoder.decode(body.subarray(2, topicEnd));
        const payloadStart = qos > 0 ? topicEnd + 2 : topicEnd;
        const payload = decoder.decode(body.subarray(payloadStart));
        this.opts.onMessage?.(topic, payload);
      }
    }
  }
}
