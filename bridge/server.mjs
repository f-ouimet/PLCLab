#!/usr/bin/env node
/**
 * PLCLab bridge: connects the PLCLab web page to an external PLC or SCADA over Modbus TCP.
 *
 *   browser (machine physics) ⇄ WebSocket ⇄ this bridge ⇄ Modbus TCP ⇄ OpenPLC / Ignition / any Modbus master
 *
 * It also serves the built web app, so you only need one address:  http://localhost:8080
 *
 * Usage:  node bridge/server.mjs [--http-port 8080] [--modbus-port 5020] [--modbus-host 0.0.0.0]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ModbusTcpServer } from './modbus.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const HTTP_PORT = Number(args['http-port'] ?? 8080);
const MODBUS_PORT = Number(args['modbus-port'] ?? 5020);
const MODBUS_HOST = args['modbus-host'] ?? '0.0.0.0';
const DIST = path.resolve(fileURLToPath(new URL('../dist', import.meta.url)));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

export async function startBridge({ httpPort = HTTP_PORT, modbusPort = MODBUS_PORT, modbusHost = MODBUS_HOST, quiet = false } = {}) {
  const log = quiet ? () => {} : (...a) => console.log(...a);
  const modbus = new ModbusTcpServer();
  const actualModbusPort = await modbus.listen(modbusPort, modbusHost);

  // ---- Static web app ----
  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    let file = path.join(DIST, decodeURIComponent(url.pathname));
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end(fs.existsSync(DIST) ? 'Not found' : 'The web app is not built yet. Run "npm run build" first.');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });

  // ---- WebSocket link to the browser ----
  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin ?? '';
    const ok = !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin) || /^https:\/\/[\w-]+\.github\.io$/.test(origin);
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/bridge' || !ok) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  let browser = null;
  let map = [];
  let lastSent = '';
  let lastRequest = 0;
  const origProcess = modbus.process.bind(modbus);
  modbus.process = (pdu) => { lastRequest = Date.now(); return origProcess(pdu); };

  const readOutputs = () => {
    const values = {};
    const remote = {};
    for (const e of map) {
      if (e.table === 'coil') (e.dir === 'command' ? remote : values)[e.name] = Boolean(modbus.coils[e.addr]);
      if (e.table === 'hr') values[e.name] = (modbus.holdingRegisters[e.addr] << 16) >> 16; // signed INT
    }
    return { values, remote };
  };

  const push = (force = false) => {
    if (!browser || browser.readyState !== 1) return;
    const msg = JSON.stringify({ type: 'outputs', ...readOutputs() });
    if (msg !== lastSent || force) {
      browser.send(msg);
      lastSent = msg;
    }
  };
  modbus.onWrite = () => push();

  wss.on('connection', (ws) => {
    browser?.close();
    browser = ws;
    log('Browser connected.');
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg.type === 'hello' && Array.isArray(msg.map)) {
        map = msg.map.filter((e) => Number.isInteger(e.addr) && e.addr >= 0 && e.addr < 1000);
        modbus.coils.fill(0); modbus.discreteInputs.fill(0); modbus.inputRegisters.fill(0); modbus.holdingRegisters.fill(0);
        log(`Machine "${msg.machine}": ${map.length} signals mapped.`);
        if (!quiet) console.table(map.map((e) => ({ signal: e.name, table: e.table, address: e.addr, dir: e.dir })));
        push(true);
      } else if (msg.type === 'inputs' && msg.values) {
        for (const e of map) {
          if (!(e.name in msg.values)) continue;
          const v = msg.values[e.name];
          if (e.table === 'di') modbus.discreteInputs[e.addr] = v ? 1 : 0;
          if (e.table === 'ir') modbus.inputRegisters[e.addr] = Number(v) & 0xffff;
        }
      }
    });
    ws.on('close', () => { if (browser === ws) browser = null; log('Browser disconnected.'); });
    push(true);
  });

  // Status heartbeat: lets the page show whether a PLC is polling us.
  const timer = setInterval(() => {
    if (browser?.readyState === 1) {
      browser.send(JSON.stringify({ type: 'status', modbusClients: modbus.clients.size, lastRequestMs: lastRequest ? Date.now() - lastRequest : null }));
    }
    push();
  }, 250);

  await new Promise((resolve) => httpServer.listen(httpPort, '127.0.0.1', resolve));
  const actualHttpPort = httpServer.address().port;
  log(`\nPLCLab bridge running`);
  log(`  Web app:     http://localhost:${actualHttpPort}`);
  log(`  Modbus TCP:  port ${actualModbusPort} on ${modbusHost} (point OpenPLC / Ignition here)\n`);

  return {
    httpPort: actualHttpPort,
    modbusPort: actualModbusPort,
    modbus,
    async close() {
      clearInterval(timer);
      for (const c of wss.clients) c.terminate();
      wss.close();
      await new Promise((r) => httpServer.close(() => r()));
      await modbus.close();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startBridge().catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port already in use: ${e.message}. Try --http-port or --modbus-port.` : e);
    process.exit(1);
  });
}
