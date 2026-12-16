import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
// @ts-expect-error plain JS module without types
import { startBridge } from '../bridge/server.mjs';
// @ts-expect-error plain JS module without types
import { ModbusTcpServer } from '../bridge/modbus.mjs';
import { buildIoMap, ignitionPath, modbusRef, openPlcAddress } from '../src/bridge/ioMap';
import { STATION_IO } from '../src/machines/sorter/model';
import { TANK_IO } from '../src/machines/tank/model';

/** Minimal Modbus TCP client: send one PDU, get the response PDU. */
function request(port: number, pdu: number[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => {
      const head = Buffer.alloc(7);
      head.writeUInt16BE(1, 0);
      head.writeUInt16BE(0, 2);
      head.writeUInt16BE(pdu.length + 1, 4);
      head[6] = 1;
      s.write(Buffer.concat([head, Buffer.from(pdu)]));
    });
    s.on('data', (d: Buffer) => { resolve(d.subarray(7)); s.end(); });
    s.on('error', reject);
  });
}

describe('Modbus server PDUs', () => {
  const m = new ModbusTcpServer();
  it('reads discrete inputs bit-packed', () => {
    m.discreteInputs[0] = 1; m.discreteInputs[2] = 1; m.discreteInputs[9] = 1;
    expect([...m.process(Buffer.from([2, 0, 0, 0, 10]))]).toEqual([2, 2, 0b101, 0b10]);
  });
  it('writes multiple coils and holding registers', () => {
    m.process(Buffer.from([15, 0, 3, 0, 3, 1, 0b101]));
    expect([...m.coils.subarray(3, 6)]).toEqual([1, 0, 1]);
    m.process(Buffer.from([16, 0, 1, 0, 2, 4, 0, 7, 0xff, 0xff]));
    expect([...m.holdingRegisters.subarray(1, 3)]).toEqual([7, 65535]);
  });
  it('returns exceptions for bad function codes and addresses', () => {
    expect([...m.process(Buffer.from([8, 0, 0, 0, 1]))]).toEqual([0x88, 1]);
    expect([...m.process(Buffer.from([3, 0x03, 0xe7, 0, 2]))]).toEqual([0x83, 2]);
  });
});

describe('I/O map', () => {
  it('maps the sorter for OpenPLC and Ignition', () => {
    const map = buildIoMap(STATION_IO);
    const sensor = map.find((e) => e.name === 'Sensor')!;
    expect(sensor).toMatchObject({ table: 'di', addr: 2 });
    expect(openPlcAddress(sensor)).toBe('%IX100.2');
    expect(ignitionPath(sensor)).toBe('[PLCLab]DI3');
    expect(modbusRef(sensor)).toBe('10003');
    const pusher = map.find((e) => e.name === 'Pusher')!;
    expect(openPlcAddress(pusher)).toBe('%QX100.1');
    expect(map.filter((e) => e.dir === 'command').map((e) => [e.name, e.addr])).toEqual([['Start', 100], ['Stop', 101]]);
  });
  it('puts analog values in input registers', () => {
    const level = buildIoMap(TANK_IO).find((e) => e.name === 'Level')!;
    expect(level).toMatchObject({ table: 'ir', addr: 0 });
    expect(openPlcAddress(level)).toBe('%IW100');
  });
});

describe('Bridge end to end', () => {
  let bridge: { httpPort: number; modbusPort: number; close(): Promise<void> };
  let ws: WebSocket;
  const received: { type: string; values?: Record<string, unknown>; remote?: Record<string, boolean> }[] = [];

  beforeAll(async () => {
    bridge = await startBridge({ httpPort: 0, modbusPort: 0, modbusHost: '127.0.0.1', quiet: true });
    ws = new WebSocket(`ws://127.0.0.1:${bridge.httpPort}/bridge`);
    ws.on('message', (d) => received.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', machine: 'tank', map: buildIoMap(TANK_IO) }));
  });
  afterAll(async () => {
    ws.close();
    await bridge.close();
  });

  const waitFor = async (pred: () => boolean) => {
    for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(pred()).toBe(true);
  };

  it('a PLC reads the machine inputs', async () => {
    ws.send(JSON.stringify({ type: 'inputs', values: { LevelLow: true, LevelHigh: false, Level: 42 } }));
    await new Promise((r) => setTimeout(r, 50));
    expect([...(await request(bridge.modbusPort, [2, 0, 0, 0, 4]))]).toEqual([2, 1, 0b0100]);
    expect([...(await request(bridge.modbusPort, [4, 0, 0, 0, 1]))]).toEqual([4, 2, 0, 42]);
  });

  it('a PLC writing coils drives the machine outputs, and HMI coils press buttons', async () => {
    await request(bridge.modbusPort, [5, 0, 0, 0xff, 0]); // FillValve
    await request(bridge.modbusPort, [5, 0, 100, 0xff, 0]); // remote Start
    await waitFor(() => received.some((m) => m.type === 'outputs' && m.values?.FillValve === true && m.remote?.Start === true));
  });

  it('serves the web page and rejects foreign origins', async () => {
    const res = await fetch(`http://127.0.0.1:${bridge.httpPort}/`);
    expect([200, 404]).toContain(res.status);
    const evil = new WebSocket(`ws://127.0.0.1:${bridge.httpPort}/bridge`, { origin: 'https://evil.example.com' });
    await new Promise((r) => { evil.once('error', r); evil.once('close', r); });
    expect(evil.readyState).not.toBe(WebSocket.OPEN);
  });
});
