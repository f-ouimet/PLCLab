/**
 * Runs a generated plc_core in Icarus Verilog, scan by scan, and returns its outputs.
 * Used by fpga.sim.test.ts to check the hardware against PlcRuntime.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VerilogResult } from '../src/fpga/verilog';

export function hasIverilog(): boolean {
  try {
    execFileSync('iverilog', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export interface SimResult {
  /** outputs[scan][outputName] */
  outputs: Record<string, boolean>[];
  /** Scan (0-based) on which the core faulted, or null. */
  faultAt: number | null;
}

/** stimulus[scan][inputName]; missing inputs are FALSE. */
export function simulateCore(core: VerilogResult, stimulus: Record<string, boolean>[]): SimResult {
  const ins = core.ports.filter((p) => p.dir === 'input');
  const outs = core.ports.filter((p) => p.dir === 'output');
  const n = stimulus.length;
  const inW = Math.max(ins.length, 1);
  const vec = (s: Record<string, boolean>) =>
    ins.length ? ins.map((p) => (s[p.name] ? '1' : '0')).reverse().join('') : '0';

  const tb = `
\`timescale 1ns/1ns
module tb;
  reg clk = 0, rst = 1;
  reg [${inW - 1}:0] stim [0:${n - 1}];
  reg [${inW - 1}:0] cur;
  wire fault, scan_done;
${outs.map((p) => `  wire ${p.port};`).join('\n')}
  plc_core #(.CLK_HZ(2000), .SCAN_MS(10), .SETTLE(8)) dut (
    .clk(clk), .rst(rst),
${ins.map((p, i) => `    .${p.port}(cur[${i}]),`).join('\n')}
${outs.map((p) => `    .${p.port}(${p.port}),`).join('\n')}
    .fault(fault), .scan_done(scan_done));
  always #5 clk = ~clk;
  integer k, waited;
  initial begin
    $readmemb("stim.mem", stim);
    cur = stim[0];
    repeat (3) @(posedge clk);
    @(negedge clk) rst = 0;
    for (k = 0; k < ${n}; k = k + 1) begin
      waited = 0;
      while (!scan_done && !fault && waited < 100) begin @(negedge clk); waited = waited + 1; end
      if (fault) begin $display("FAULT %0d", k); $finish; end
      if (!scan_done) begin $display("TIMEOUT %0d", k); $finish; end
      $display("OUT ${outs.map(() => '%b').join('')}"${outs.map((p) => `, ${p.port}`).join('')});
      if (k + 1 < ${n}) cur = stim[k + 1];
      @(negedge clk);
    end
    $finish;
  end
endmodule
`;
  const dir = mkdtempSync(join(tmpdir(), 'plcsim-'));
  try {
    writeFileSync(join(dir, 'plc_core.v'), core.code);
    writeFileSync(join(dir, 'tb.v'), tb);
    writeFileSync(join(dir, 'stim.mem'), stimulus.map(vec).join('\n') + '\n');
    execFileSync('iverilog', ['-g2012', '-Wall', '-o', 'sim.vvp', 'tb.v', 'plc_core.v'], { cwd: dir, stdio: 'pipe' });
    const text = execFileSync('vvp', ['-n', 'sim.vvp'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const outputs: Record<string, boolean>[] = [];
    let faultAt: number | null = null;
    for (const line of text.split('\n')) {
      if (line.startsWith('OUT ')) {
        const bits = line.slice(4).trim();
        outputs.push(Object.fromEntries(outs.map((p, i) => [p.name, bits[i] === '1'])));
      } else if (line.startsWith('FAULT ')) faultAt = Number(line.slice(6));
      else if (line.startsWith('TIMEOUT')) throw new Error(`Simulation stalled: ${line}`);
    }
    return { outputs, faultAt };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
