# PLCLab

A browser-based PLC simulator. Write a program in **ladder logic** or **Structured Text**, press **Run**, and watch it drive a small 3D factory station (conveyor, sensor, pusher, buttons, stack light).

Built for self-study, for students, and as a portfolio piece.

## Roadmap

1. **Project setup** (done): TypeScript + Vite web app, Three.js 3D view, tests, CI and GitHub Pages deploy.
2. **PLC engine**: scan cycle (read inputs → execute → write outputs), contacts, coils, timers, counters. Ladder and ST compile to one shared intermediate form.
3. **3D station**: conveyor, box spawner, photo-eye, pusher, Start/Stop buttons, stack light, all wired to PLC I/O.
4. **Editors**: drag-and-drop ladder editor with live power flow, Structured Text editor, example programs.

## Running locally

Requires Node.js 22+.

```bash
npm install
npm run dev     # open the printed http://localhost:5173 link
npm test        # run the unit tests
npm run build   # production build into dist/
```

## Project layout

```
src/
  main.ts         wires the toolbar, PLC runtime and 3D scene together
  plc/            PLC runtime (scan cycle, languages)
  scene/          Three.js factory scene
tests/            Vitest unit tests
```
