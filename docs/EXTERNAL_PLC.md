# Driving PLCLab from an external PLC (OpenPLC, Ignition, …)

PLCLab can let a **real or soft PLC** control its machines instead of the built-in one.
A small program, the **PLCLab bridge**, runs on your computer and acts as a **Modbus TCP device**:

```
PLCLab web page  ⇄  bridge (your PC)  ⇄  Modbus TCP, port 5020  ⇄  OpenPLC / Ignition / any Modbus master
 (3D machine)        WebSocket                                       (reads sensors, writes actuators)
```

Sensors and buttons become Modbus inputs your PLC reads; motors, valves and lamps are Modbus coils your PLC writes.

## 1. Start the bridge

You need [Node.js](https://nodejs.org) 22 or newer (the LTS installer is fine).

```bash
git clone https://github.com/f-ouimet/plclab.git    # or download the ZIP from GitHub
cd plclab
npm install
npm run start:bridge        # builds the web app, then starts the bridge
```

It prints:

```
PLCLab bridge running
  Web app:     http://localhost:8080
  Modbus TCP:  port 5020 on 0.0.0.0 (point OpenPLC / Ignition here)
```

Open **http://localhost:8080**, pick a machine, and set **PLC → External (Modbus)** in the toolbar.
The panel shows the full address list for that machine, and turns green once a PLC is polling.

Options: `npm run bridge -- --http-port 8081 --modbus-port 1502`.
Port **5020** is used instead of the standard 502 so it does not clash with OpenPLC's own Modbus server.
If your PLC runs on another computer, VM or Docker container, use this PC's IP address and allow port 5020 through the firewall.

## 2. Address map

Each machine's I/O is numbered in the order shown in the app. Addresses start at 0 on the wire:

| PLCLab signal | Modbus table | OpenPLC address | Ignition path (default addressing) |
|---|---|---|---|
| BOOL inputs (buttons, sensors) | Discrete inputs 0, 1, 2… | `%IX100.0`, `%IX100.1`… | `[PLCLab]DI1`, `DI2`… |
| INT inputs (e.g. tank `Level`) | Input registers 0, 1… | `%IW100`, `%IW101`… | `[PLCLab]IR1`… |
| INT outputs (e.g. tank `FillValvePos`) | Holding registers 0, 1… | `%QW100`, `%QW101`… | `[PLCLab]HR1`… |
| BOOL outputs (motors, valves, lamps) | Coils 0, 1, 2… | `%QX100.0`, `%QX100.1`… | `[PLCLab]C1`, `C2`… |
| HMI Start / Stop buttons | Coils 100, 101 | (not mapped) | `[PLCLab]C101`, `C102` |

Writing 1 to the HMI coils acts like holding the panel's Start / Stop button, so an Ignition screen can operate the machine.

**Box sorter**

| Signal | Modbus | OpenPLC | Ignition |
|---|---|---|---|
| Start | DI 0 | %IX100.0 | DI1 |
| Stop | DI 1 | %IX100.1 | DI2 |
| Sensor | DI 2 | %IX100.2 | DI3 |
| RedBox | DI 3 | %IX100.3 | DI4 |
| PusherOut | DI 4 | %IX100.4 | DI5 |
| PusherIn | DI 5 | %IX100.5 | DI6 |
| Conveyor | Coil 0 | %QX100.0 | C1 |
| Pusher | Coil 1 | %QX100.1 | C2 |
| LampGreen | Coil 2 | %QX100.2 | C3 |
| LampRed | Coil 3 | %QX100.3 | C4 |

**Water tank**

| Signal | Modbus | OpenPLC | Ignition |
|---|---|---|---|
| Start | DI 0 | %IX100.0 | DI1 |
| Stop | DI 1 | %IX100.1 | DI2 |
| LevelLow | DI 2 | %IX100.2 | DI3 |
| LevelHigh | DI 3 | %IX100.3 | DI4 |
| Level (0–100) | IR 0 | %IW100 | IR1 |
| FillValve | Coil 0 | %QX100.0 | C1 |
| DrainValve | Coil 1 | %QX100.1 | C2 |
| Mixer | Coil 2 | %QX100.2 | C3 |
| LampGreen | Coil 3 | %QX100.3 | C4 |
| LampRed | Coil 4 | %QX100.4 | C5 |
| FillValvePos (0–100) | HR 0 | %QW100 | HR1 |

**Vision inspection**: the app's External panel lists every address. BOOL inputs are DI 0–8 (`%IX100.0`–`%IX101.0`), `CamCode` is IR 0 (`%IW100`), outputs are coils 0–4. For OpenPLC: Discrete Inputs **9**, Coils **5**, Input Registers **1**.

## 3. OpenPLC

OpenPLC Runtime reads remote I/O through **Slave Devices** ([OpenPLC docs](https://openplcproject.github.io/runtime/modbus-slaves)).

1. In the OpenPLC Runtime web page, open **Slave Devices → Add new device**.
2. Device type **Generic Modbus TCP Device**, IP address of the PC running the bridge (`127.0.0.1` if it is the same machine and OpenPLC is not in Docker/VM), port **5020**, slave ID 1.
3. Set the ranges (all start addresses **0**):
   - Discrete Inputs: size = number of BOOL inputs (sorter **6**, tank **4**)
   - Coils: size = number of BOOL outputs (sorter **4**, tank **5**)
   - Input Registers: sorter **0**, tank **1**
   - Holding Registers - Read: **0**
   - Holding Registers - Write: sorter **0**, tank **1** (FillValvePos)
4. Save, then upload and start a program that uses the addresses above, for example the sorter in Structured Text:

```st
PROGRAM sorter
  VAR
    Start AT %IX100.0 : BOOL;
    Stop AT %IX100.1 : BOOL;
    Sensor AT %IX100.2 : BOOL;
    RedBox AT %IX100.3 : BOOL;
    Conveyor AT %QX100.0 : BOOL;
    Pusher AT %QX100.1 : BOOL;
    LampGreen AT %QX100.2 : BOOL;
    LampRed AT %QX100.3 : BOOL;
    Kick : TP;
  END_VAR
  Conveyor := (Start OR Conveyor) AND NOT Stop;
  Kick(IN := Conveyor AND Sensor AND RedBox, PT := T#600ms);
  Pusher := Kick.Q;
  LampGreen := Conveyor;
  LampRed := NOT Conveyor;
END_PROGRAM
```

If you add more than one slave device, OpenPLC numbers them one after another, so the second device's addresses start after the first one's. Keep PLCLab as the only (or first) slave to use the table above unchanged.

## 4. Ignition

Ignition connects to Modbus TCP devices with its built-in Modbus driver ([Ignition docs: connecting to a Modbus device](https://docs.inductiveautomation.com/docs/8.1/ignition-modules/opc-ua/opc-ua-drivers/modbus/connecting-to-modbus-device), [addressing](https://www.docs.inductiveautomation.com/docs/8.1/ignition-modules/opc-ua/opc-ua-drivers/modbus/modbus-addressing)).

1. In the Gateway, add a new **Device Connection** of type **Modbus TCP**, named **PLCLab**, hostname = the bridge PC's IP, port **5020**.
2. In the Designer, create OPC tags with item paths such as `ns=1;s=[PLCLab]DI3` (sorter Sensor) or `ns=1;s=[PLCLab]C1` (Conveyor). Use the Ignition column of the table above. If you switch on *zero-based addressing* in the device settings, subtract 1 from each number.

Two ways to use it:

- **As the HMI next to OpenPLC.** OpenPLC runs the logic; Ignition reads the sensors and coils for screens and alarms. Make momentary buttons that write `[PLCLab]C101` (Start) and `[PLCLab]C102` (Stop). Don't write coils 1–5 from Ignition while OpenPLC is running: OpenPLC rewrites them every scan.
- **As the controller.** Without OpenPLC, Ignition can write the output coils itself (tag change or timer gateway scripts). Fine for learning; real plants keep control logic in the PLC.

## 5. Challenges with an external PLC

Challenges work in external mode too: the challenge presses the panel buttons and injects faults, and judges whatever your external PLC does.

## Troubleshooting

- **Panel says "Disconnected"**: the bridge isn't running, or the address in the panel is wrong (default `ws://localhost:8080/bridge`).
- **"Waiting for a PLC to poll"**: check the IP and port in OpenPLC / Ignition, that OpenPLC is *running*, and your firewall.
- **Using the hosted (GitHub Pages) version of PLCLab**: some browsers block a secure page from talking to your PC. Open the app from the bridge itself at http://localhost:8080 instead.
