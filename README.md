# PLCLab

A browser-based PLC simulator. Write a program in **ladder logic** or **Structured Text**, press **Run**, and watch it drive a small 3D factory station (conveyor, sensor, pusher, buttons, stack light).

Built for self-study, for students, and as a portfolio piece.

## Roadmap

1. **Project setup** (done): TypeScript + Vite web app, Three.js 3D view, tests, CI and GitHub Pages deploy.
2. **PLC engine** (done): scan cycle (read inputs → execute → write outputs), contacts, coils, timers, counters. Ladder and ST compile to one shared intermediate form.
3. **3D station** (done): conveyor, box feeder, photo-eye + colour sensor, pusher with limit switches, clickable Start/Stop buttons, stack light, good/reject bins with counters.
4. **Editors** (done): drag-and-drop ladder editor with live power flow and timer/counter values, Structured Text editor with highlighting and error lines, example programs, autosave in the browser.
5. **Water tank station** (done): fill and drain valves, mixer, low/high level switches and a 0–100 % level transmitter. Pick it from the **Machine** menu (or `?machine=tank`).

## The PLC engine

`src/plc/` is a small, self-contained PLC:

- **Scan cycle** with a process image: inputs are frozen at the start of each scan, outputs published at the end. Fixed 10 ms scans on a virtual clock, so timers are exact and repeatable. Stop (or a fault) turns every output off.
- **One shared intermediate form** (`ir.ts`). Ladder (`ladder/compile.ts`) and Structured Text (`st/parser.ts`) both compile to it; adding another IEC 61131-3 language means writing one more compiler.
- **Function blocks**: TON, TOF, TP, CTU, CTD, R_TRIG, F_TRIG, and **PID** (`EN, SP, PV, KP, TI, TD, OUT_MIN, OUT_MAX` → `OUT, ERR`).
- **Ladder**: NO / NC / rising (P) / falling (N) contacts, series and parallel branches, timer/counter boxes, OUT / NEG / SET / RESET coils. Every element's power state is recorded so the editor can show live power flow.
- **Structured Text** subset: `VAR ... END_VAR`, `:=`, `IF / ELSIF / ELSE / END_IF`, FB calls like `T1(IN := Start, PT := T#2s);`, `T1.Q`, `NOT AND & OR XOR`, comparisons, `+ - * / MOD`, `T#1m30s` literals, `(* *)` and `//` comments. Names are case-insensitive. Errors give line and column.

```st
VAR
  Delay : TON;
END_VAR
Motor := (Start OR Motor) AND NOT Stop;   (* seal-in starter *)
Delay(IN := Sensor, PT := T#2s);
Lamp := Delay.Q;
```

## The sorting station

Boxes arrive on a conveyor; about a third are red (defective). Your program should run the belt and push red boxes into the reject bin. The HUD counts good, rejected and *mistakes* (a red box in the good bin or a good box rejected).

| Signal | Dir | Meaning |
|---|---|---|
| `Start`, `Stop` | IN | Panel buttons, TRUE while pressed |
| `Sensor` | IN | Photo-eye: a box is under the sensor |
| `RedBox` | IN | Colour sensor: that box is red |
| `PusherOut`, `PusherIn` | IN | Pusher limit switches |
| `Conveyor` | OUT | Conveyor motor |
| `Pusher` | OUT | Pusher valve, extends while TRUE |
| `LampGreen`, `LampRed` | OUT | Stack light |

Add `?autostart` to the URL to run and press Start automatically.

## Challenges and faults

Open **🏁 Challenges** above the editor, pick a task and press **Start challenge**. Challenges are grouped by difficulty: ★ Beginner (start/stop, lamps, level band), ★★ Intermediate (sorting, batches, camera inspection) and ★★★ Advanced (fault detection, PID tuning, sensor plausibility, defect grading by result code, dirty-lens detection). PLCLab resets the machine, runs your program, presses the panel buttons itself and tells you whether you passed. Some challenges inject a fault (a jammed belt, a stuck valve) that your program must detect. Completed challenges get a ✓.

The **⚠ Faults** menu in the 3D view lets you break things yourself: jam the conveyor, kill a sensor, seize the pusher, freeze the level transmitter…

## External PLCs (OpenPLC, Ignition)

Set **PLC → External (Modbus)** and run the bridge (`npm run start:bridge`) to drive the machines from OpenPLC, Ignition or any Modbus TCP master. Full setup: [docs/EXTERNAL_PLC.md](docs/EXTERNAL_PLC.md).

## Using the editors

- **Ladder**: drag a part from the palette onto a **+** slot (or click a part, then click a slot). Contacts and boxes go on the rung; coils go in the right-hand column. Click an element to change its tag, timer time or counter preset; *Delete* removes it. `M1`–`M8` are spare memory bits.
- **Structured Text**: type your program; press **Run** and any error is shown with its line highlighted.
- **Run** compiles the program on the visible tab and starts the PLC. Editing is locked while running; in ladder view, energised wires and elements turn green.
- Your programs are saved in the browser automatically. **Examples** loads ready-made programs and exercises.

## The water tank

| Signal | Dir | Meaning |
|---|---|---|
| `Start`, `Stop` | IN | Panel buttons |
| `LevelLow`, `LevelHigh` | IN | Level switches at 20 % and 80 % |
| `Level` | IN (INT) | Level transmitter, 0–100 % |
| `FillValve` | OUT | Inlet fully open, 50 L/s into a 1000 L tank |
| `FillValvePos` | OUT (INT) | Inlet position 0–100 %, for PID control |
| `DrainValve` | OUT | Drain, flow falls with level |
| `Mixer` | OUT | Mixer motor; running it below 20 % counts as dry mixing |
| `LampGreen`, `LampRed` | OUT | Stack light |

A small tap is always open, so the level drifts down on its own. Examples: level control in ladder and ST, **PID level control** (ladder PID box and ST), a fill/mix/drain batch sequence, and an overflow exercise to fix. The *Extra demand* fault adds a 15 L/s disturbance for tuning practice.

## The vision inspection line

A packaging line with a **smart camera** that checks each box's label (missing, skewed or damaged labels must be rejected). It works like a real vision sensor on discrete I/O:

| Signal | Dir | Meaning |
|---|---|---|
| `CamPE` | IN | Photo-eye at the camera: a box is in view |
| `CamTrigger` | OUT | Rising edge takes a picture |
| `CamBusy` | IN | Camera is processing (~120 ms) |
| `CamDone` | IN | Result valid, until the next trigger |
| `CamPass` | IN | Label OK (valid with `CamDone`) |
| `CamCode` | IN (INT) | 0 OK, 1 missing, 2 skewed, 3 damaged, 9 no part |
| `Sensor`, `Pusher`, `PusherOut/In` | | Reject station, as on the sorter |

The program has to trigger the camera, catch the result, and **remember it until the box reaches the pusher** (box tracking). Examples in ladder and ST; challenges: inspect 10 boxes, and a camera watchdog for when the camera goes offline.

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
  main.ts         wires the toolbar, editors, PLC runtime and machine together
  plc/            PLC engine (IR, interpreter, scan cycle, ladder + ST compilers)
  machines/       one folder per machine: model (physics + I/O), view (Three.js), examples
  ui/             ladder and Structured Text editors
  bridge/         browser side of the external-PLC bridge (I/O map, WebSocket client)
bridge/           the bridge program: Modbus TCP server + web server (Node.js)
docs/             guides (external PLC setup)
tests/            Vitest unit tests
```

## License

[MIT](LICENSE)
