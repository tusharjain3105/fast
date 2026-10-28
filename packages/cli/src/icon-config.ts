// PRD-131: the `icons` block of fast.config.ts.

import type { IconCompileOptions } from "../../compiler/src/icons";
import type { FastIconsConfig } from "../../core/src/config";

export interface IconConfig {
  /** What every compile of an app module is given. */
  compile: IconCompileOptions;
  /** The sets `.fast/icons.d.ts` types; undefined types every installed @iconify-json set. */
  sets: string[] | undefined;
}

function shown(value: unknown): string {
  return typeof value === "string" || typeof value === "object"
    ? JSON.stringify(value)
    : String(value);
}

export function readIconSets(sets: unknown): string[] | undefined {
  if (sets === undefined) return undefined;
  if (!Array.isArray(sets)) {
    throw new Error(`fast.config.ts: icons.sets must be an array, not ${shown(sets)}.`);
  }
  for (const name of sets) {
    if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name)) {
      throw new Error(
        `fast.config.ts: icons.sets holds Iconify set names such as "lucide", not ${shown(name)}.`,
      );
    }
  }
  return sets as string[];
}

export function readIconScale(scale: unknown): number | undefined {
  if (scale === undefined) return undefined;
  if (typeof scale !== "number" || !Number.isFinite(scale)) {
    throw new Error(`fast.config.ts: icons.scale must be a number, not ${shown(scale)}.`);
  }
  if (scale <= 0) {
    throw new Error(`fast.config.ts: icons.scale must be a number above 0, not ${scale}.`);
  }
  return scale;
}

export function readIconConfig(fastConfig: { icons?: unknown } | undefined): IconConfig {
  const icons = fastConfig?.icons;
  if (icons === undefined || icons === null) return { compile: {}, sets: undefined };
  const compile: IconCompileOptions = {};
  const scale = readIconScale((icons as FastIconsConfig).scale);
  if (scale !== undefined) compile.scale = scale;
  const defaultClass = (icons as FastIconsConfig).defaultClass;
  if (defaultClass !== undefined) compile.defaultClass = defaultClass;
  return { compile, sets: readIconSets((icons as FastIconsConfig).sets) };
}
