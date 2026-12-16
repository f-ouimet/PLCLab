# Running your PLC program on an FPGA

PLCLab can turn a ladder or Structured Text program into Verilog, the language FPGAs are
configured with, and give you a complete project for a real board.

![FPGA board dialog](images/fpga-tang-nano-9k.png)

## Supported boards

| Board | FPGA | Clock | On-board I/O | Toolchain |
|---|---|---|---|---|
| Sipeed Tang Nano 9K | Gowin GW1NR-9 (QN88) | 27 MHz | 6 LEDs, 2 buttons, 2 headers | Yosys, nextpnr-himbaechel, [Apicula](https://github.com/YosysHQ/apicula), openFPGALoader |
| Lattice iCE40-HX8K Breakout | iCE40HX8K (CT256) | 12 MHz | 8 LEDs, 4 headers (J1 to J4) | Yosys, nextpnr-ice40, [IceStorm](https://github.com/YosysHQ/icestorm) |

The easiest way to get every tool is the [OSS CAD Suite](https://github.com/YosysHQ/oss-cad-suite-build).

Pin data comes from the [LiteX board file](https://github.com/litex-hub/litex-boards/blob/master/litex_boards/platforms/sipeed_tang_nano_9k.py)
and [Apicula's example](https://github.com/YosysHQ/apicula/blob/master/examples/tangnano9k.cst) for the Tang Nano 9K,
and from [IceStorm's example](https://github.com/YosysHQ/icestorm/blob/master/examples/hx8kboard/hx8kboard.pcf) and
Amaranth's board file for the iCE40. The Tang Nano's LEDs and buttons are marked active low by default; untick **Active low** if
yours behave the other way round.

## Using it

1. Write and test your program in the simulator as usual.
2. Press **🔌 FPGA** and pick your board.
3. Click a signal in the table, then click a pin on the board drawing (or use the drop-down).
   Inputs can go to buttons or header pins, outputs to LEDs or header pins. **Auto-assign** puts
   inputs on buttons and outputs on LEDs. There are three extra signals: a **RUN light** that blinks
   while the PLC runs, a **FAULT light**, and a **RESET button**.
4. Press **Download project (.zip)**, unzip it, run `make`, then `make load` (Tang Nano) or
   `make flash` (iCE40).

On the iCE40-HX8K Breakout there are no user buttons, so wire inputs to the J1 to J4 headers. The
drawing shows each header pin with the FPGA ball name the board prints next to it (header contents
from [Amaranth's board file](https://github.com/amaranth-lang/amaranth-boards/blob/main/amaranth_boards/ice40_hx8k_b_evn.py)).
Red pins are already used by the board (clock, USB serial, LEDs). Square pins are power or ground.

## How the hardware works

`plc_core.v` is a scan-cycle PLC, just like the simulator:

1. Every 10 ms a counter advances the PLC clock and latches the inputs.
2. A few clock cycles later the whole program runs in **one clock edge**. Verilog blocking
   assignments (`=`) keep the top-to-bottom order of rungs, so later rungs see what earlier ones wrote.
3. The outputs are copied to the pins.

TON, TOF, TP, CTU, CTD, R_TRIG and F_TRIG are translated line by line from `src/plc/fb.ts`, and
timers count real milliseconds from the board clock. Numbers are 32-bit signed integers; REAL is not
supported. A division by zero stops the PLC and turns the outputs off, like a fault in the simulator.

`top.v` adds a power-on reset, two flip-flops on every input (so a pin changing at the wrong moment
cannot upset the logic) and the pin polarity.

The sorter's ladder example uses 328 of the iCE40-HX8K's 7,680 logic cells (4 %) and meets timing at
32 MHz, well above the board's 12 MHz clock.

## How it is tested

`tests/fpga.sim.test.ts` runs every example program twice, once in the browser PLC and once as
Verilog in [Icarus Verilog](https://github.com/steveicarus/iverilog), with the same inputs, and
compares every output after every scan. The inputs come both from the 3D machine models running in a
closed loop and from random button presses. One more program exercises every function block,
integer maths, `ELSIF` chains and a division-by-zero fault. CI installs Icarus Verilog to run these.

`tests/fpga.test.ts` also runs the full Yosys and nextpnr flow for both boards when the tools are
installed (it is skipped in CI).
