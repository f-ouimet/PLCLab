/** Browser side of the bridge: sends machine inputs, receives PLC outputs over a WebSocket. */
import type { Value } from '../plc';
import type { MapEntry } from './ioMap';

export type BridgeState = 'disconnected' | 'connecting' | 'connected';

export interface BridgeStatus {
  state: BridgeState;
  /** Modbus clients (PLCs / SCADA) connected to the bridge. */
  modbusClients: number;
  /** Milliseconds since the last Modbus request, or null if none yet. */
  lastRequestMs: number | null;
}

export class BridgeClient {
  outputs: Record<string, Value> = {};
  remote: Record<string, boolean> = {};
  status: BridgeStatus = { state: 'disconnected', modbusClients: 0, lastRequestMs: null };
  onStatus: (s: BridgeStatus) => void = () => {};
  private ws: WebSocket | null = null;
  private lastInputs = '';
  private lastSendAt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private wanted = false;

  constructor(private url: string, private machine: string, private map: MapEntry[]) {}

  connect(): void {
    this.wanted = true;
    this.open();
  }

  disconnect(): void {
    this.wanted = false;
    if (this.retry) clearTimeout(this.retry);
    this.ws?.close();
    this.ws = null;
    this.outputs = {};
    this.remote = {};
    this.setStatus({ state: 'disconnected', modbusClients: 0, lastRequestMs: null });
  }

  /** Send inputs when they change, and at least every 500 ms. */
  sendInputs(values: Record<string, Value>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const json = JSON.stringify(values);
    const now = performance.now();
    if (json === this.lastInputs && now - this.lastSendAt < 500) return;
    this.lastInputs = json;
    this.lastSendAt = now;
    this.ws.send(JSON.stringify({ type: 'inputs', values }));
  }

  private open(): void {
    this.setStatus({ ...this.status, state: 'connecting' });
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', machine: this.machine, map: this.map }));
      this.lastInputs = '';
      this.setStatus({ ...this.status, state: 'connected' });
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'outputs') {
        this.outputs = msg.values ?? {};
        this.remote = msg.remote ?? {};
      } else if (msg.type === 'status') {
        this.setStatus({ state: 'connected', modbusClients: msg.modbusClients, lastRequestMs: msg.lastRequestMs });
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.outputs = {};
      this.remote = {};
      this.setStatus({ state: 'disconnected', modbusClients: 0, lastRequestMs: null });
      this.scheduleRetry();
    };
  }

  private scheduleRetry(): void {
    if (!this.wanted) return;
    this.retry = setTimeout(() => this.open(), 2000);
  }

  private setStatus(s: BridgeStatus): void {
    this.status = s;
    this.onStatus(s);
  }
}

/** Where the bridge most likely is: the page's own server if it is the bridge, else localhost:8080. */
export function defaultBridgeUrl(): string {
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port !== '5173' && location.port !== '4173';
  return local ? `ws://${location.host}/bridge` : 'ws://localhost:8080/bridge';
}
