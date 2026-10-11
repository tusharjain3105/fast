import { describe, expect, it } from "bun:test";
import os from "node:os";

import { captureMachine, machineKey } from "../src/machine";

// ---------------------------------------------------------------------------
// Task 1: machine capture
// ---------------------------------------------------------------------------

describe("machine — captureMachine", () => {
  it("records CPU model, core count, memory and OS from this machine", () => {
    const machine = captureMachine();
    expect(machine.cpuModel).toBe(os.cpus()[0]?.model.trim() ?? "unknown");
    expect(machine.cores).toBe(os.cpus().length);
    expect(machine.cores).toBeGreaterThan(0);
    expect(machine.memoryBytes).toBe(os.totalmem());
    expect(machine.os).toEqual({ platform: os.platform(), release: os.release(), arch: os.arch() });
  });

  it("does not record the hostname — results get published", () => {
    const serialized = JSON.stringify(captureMachine());
    expect(serialized).not.toContain(os.hostname());
  });

  it("is stable across calls", () => {
    expect(captureMachine()).toEqual(captureMachine());
  });
});

describe("machine — machineKey", () => {
  const base = {
    cpuModel: "Apple M3 Pro",
    cores: 12,
    memoryBytes: 36 * 1024 ** 3,
    os: { platform: "darwin", release: "27.0.0", arch: "arm64" },
  };

  it("same hardware — same key", () => {
    expect(machineKey(base)).toBe(machineKey({ ...base }));
  });

  it("an OS point release keeps the key, so a minor update does not orphan the history", () => {
    expect(machineKey(base)).toBe(machineKey({ ...base, os: { ...base.os, release: "27.0.1" } }));
  });

  it("different CPU, cores, memory, platform or arch — different key", () => {
    const key = machineKey(base);
    expect(machineKey({ ...base, cpuModel: "Apple M4" })).not.toBe(key);
    expect(machineKey({ ...base, cores: 8 })).not.toBe(key);
    expect(machineKey({ ...base, memoryBytes: 16 * 1024 ** 3 })).not.toBe(key);
    expect(machineKey({ ...base, os: { ...base.os, platform: "linux" } })).not.toBe(key);
    expect(machineKey({ ...base, os: { ...base.os, arch: "x64" } })).not.toBe(key);
  });

  it("captureMachine fills the key", () => {
    const machine = captureMachine();
    expect(machine.key).toBe(machineKey(machine));
  });
});
