import { createHash } from "node:crypto";
import os from "node:os";

import type { Machine } from "./schema";

type MachineFields = Omit<Machine, "key">;

// The OS release is left out on purpose: a point update would otherwise start a
// fresh history and hide a regression behind "no previous run". It is still recorded.
export function machineKey(machine: MachineFields): string {
  const identity = [
    machine.cpuModel,
    machine.cores,
    machine.memoryBytes,
    machine.os.platform,
    machine.os.arch,
  ].join("|");
  return createHash("sha256").update(identity).digest("hex").slice(0, 12);
}

/** No hostname or user name: result files are meant to be published. */
export function captureMachine(): Machine {
  const cpus = os.cpus();
  const fields: MachineFields = {
    cpuModel: cpus[0]?.model.trim() ?? "unknown",
    cores: cpus.length,
    memoryBytes: os.totalmem(),
    os: { platform: os.platform(), release: os.release(), arch: os.arch() },
  };
  return { key: machineKey(fields), ...fields };
}
