/**
 * A small Modbus TCP server (slave) with four data tables.
 *
 * Supports function codes 1, 2, 3, 4 (reads), 5, 6 (single writes) and 15, 16 (multiple
 * writes). Any unit id is accepted. Addresses are zero-based on the wire, as in the
 * Modbus spec.
 */
import net from 'node:net';

export const TABLE_SIZE = 1000;

const EX_ILLEGAL_FUNCTION = 1;
const EX_ILLEGAL_ADDRESS = 2;
const EX_ILLEGAL_VALUE = 3;

export class ModbusTcpServer {
  constructor() {
    this.coils = new Uint8Array(TABLE_SIZE);
    this.discreteInputs = new Uint8Array(TABLE_SIZE);
    this.inputRegisters = new Uint16Array(TABLE_SIZE);
    this.holdingRegisters = new Uint16Array(TABLE_SIZE);
    /** Called after a client writes coils or holding registers. */
    this.onWrite = () => {};
    this.clients = new Set();
    this.server = net.createServer((sock) => this.#handle(sock));
  }

  listen(port, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => resolve(this.server.address().port));
    });
  }

  close() {
    for (const c of this.clients) c.destroy();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  #handle(sock) {
    this.clients.add(sock);
    let buf = Buffer.alloc(0);
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      // MBAP header: transaction(2) protocol(2) length(2) unit(1), then PDU of length-1 bytes.
      while (buf.length >= 7) {
        const len = buf.readUInt16BE(4);
        if (len < 2 || len > 254) { sock.destroy(); return; }
        if (buf.length < 6 + len) break;
        const frame = buf.subarray(0, 6 + len);
        buf = buf.subarray(6 + len);
        const pdu = this.process(frame.subarray(7));
        const head = Buffer.alloc(7);
        frame.copy(head, 0, 0, 4);
        head.writeUInt16BE(pdu.length + 1, 4);
        head[6] = frame[6];
        sock.write(Buffer.concat([head, pdu]));
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => this.clients.delete(sock));
  }

  /** Handle one request PDU and return the response PDU. Exposed for tests. */
  process(pdu) {
    const fc = pdu[0];
    const exception = (code) => Buffer.from([fc | 0x80, code]);
    if (pdu.length < 5) return exception(EX_ILLEGAL_VALUE);
    const addr = pdu.readUInt16BE(1);
    const qty = pdu.readUInt16BE(3);
    const inRange = (n) => addr + n <= TABLE_SIZE;

    switch (fc) {
      case 1: case 2: {
        if (qty < 1 || qty > 2000) return exception(EX_ILLEGAL_VALUE);
        if (!inRange(qty)) return exception(EX_ILLEGAL_ADDRESS);
        const table = fc === 1 ? this.coils : this.discreteInputs;
        const bytes = Buffer.alloc(Math.ceil(qty / 8));
        for (let i = 0; i < qty; i++) if (table[addr + i]) bytes[i >> 3] |= 1 << (i & 7);
        return Buffer.concat([Buffer.from([fc, bytes.length]), bytes]);
      }
      case 3: case 4: {
        if (qty < 1 || qty > 125) return exception(EX_ILLEGAL_VALUE);
        if (!inRange(qty)) return exception(EX_ILLEGAL_ADDRESS);
        const table = fc === 3 ? this.holdingRegisters : this.inputRegisters;
        const out = Buffer.alloc(2 + qty * 2);
        out[0] = fc;
        out[1] = qty * 2;
        for (let i = 0; i < qty; i++) out.writeUInt16BE(table[addr + i], 2 + i * 2);
        return out;
      }
      case 5: {
        if (!inRange(1)) return exception(EX_ILLEGAL_ADDRESS);
        if (qty !== 0xff00 && qty !== 0) return exception(EX_ILLEGAL_VALUE);
        this.coils[addr] = qty === 0xff00 ? 1 : 0;
        this.onWrite();
        return Buffer.from(pdu.subarray(0, 5));
      }
      case 6: {
        if (!inRange(1)) return exception(EX_ILLEGAL_ADDRESS);
        this.holdingRegisters[addr] = qty;
        this.onWrite();
        return Buffer.from(pdu.subarray(0, 5));
      }
      case 15: {
        const n = pdu[5];
        if (qty < 1 || qty > 1968 || n !== Math.ceil(qty / 8) || pdu.length < 6 + n) return exception(EX_ILLEGAL_VALUE);
        if (!inRange(qty)) return exception(EX_ILLEGAL_ADDRESS);
        for (let i = 0; i < qty; i++) this.coils[addr + i] = (pdu[6 + (i >> 3)] >> (i & 7)) & 1;
        this.onWrite();
        return Buffer.from(pdu.subarray(0, 5));
      }
      case 16: {
        const n = pdu[5];
        if (qty < 1 || qty > 123 || n !== qty * 2 || pdu.length < 6 + n) return exception(EX_ILLEGAL_VALUE);
        if (!inRange(qty)) return exception(EX_ILLEGAL_ADDRESS);
        for (let i = 0; i < qty; i++) this.holdingRegisters[addr + i] = pdu.readUInt16BE(6 + i * 2);
        this.onWrite();
        return Buffer.from(pdu.subarray(0, 5));
      }
      default:
        return exception(EX_ILLEGAL_FUNCTION);
    }
  }
}
