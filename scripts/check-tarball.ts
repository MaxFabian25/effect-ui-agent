#!/usr/bin/env bun
/**
 * Fails when the packed tarball's manifest points outside the tarball: every
 * `exports` (and `bin`, if present) target must be a file inside it. Also fails
 * when the manifest still carries `publishConfig`, lifecycle scripts or dev
 * dependencies, which means the manifest rewrite was skipped.
 *
 * Usage: bun scripts/check-tarball.ts <tarball>
 */
import { posix } from "node:path";
import { Schema } from "effect";

const ManifestSchema = Schema.Record(Schema.String, Schema.Unknown);

const tar = (args: ReadonlyArray<string>): string => {
  const proc = Bun.spawnSync(["tar", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`tar ${args.join(" ")} failed:\n${proc.stderr.toString()}`);
  }
  return proc.stdout.toString();
};

/** Every string leaf of an `exports` or `bin` value. */
const targets = (value: unknown): ReadonlyArray<string> => {
  if (typeof value === "string") return [value];
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(targets);
  }
  return [];
};

const entryInPackage = (target: string): string | undefined => {
  const path = posix.normalize(target);
  if (posix.isAbsolute(path) || path === ".." || path.startsWith("../")) {
    return undefined;
  }
  return posix.join("package", path);
};

/** Problems with the tarball's manifest; empty when it ships cleanly. */
export const checkTarball = (tarball: string): ReadonlyArray<string> => {
  const entries = new Set(
    tar(["-tzf", tarball])
      .split("\n")
      .filter((entry) => entry.length > 0),
  );
  const manifest = Schema.decodeUnknownSync(ManifestSchema, {
    onExcessProperty: "error",
  })(JSON.parse(tar(["-xzOf", tarball, "package/package.json"])));
  const problems: Array<string> = [];
  const exportTargets = targets(manifest["exports"]);
  if (exportTargets.length === 0) problems.push("exports: no targets");
  for (const target of exportTargets) {
    const entry = entryInPackage(target);
    if (entry === undefined || !entries.has(entry)) {
      problems.push(`exports: ${target} is not in the tarball`);
    }
  }
  if (manifest["bin"] !== undefined) {
    const binTargets = targets(manifest["bin"]);
    if (binTargets.length === 0) problems.push("bin: no targets");
    for (const target of binTargets) {
      const entry = entryInPackage(target);
      if (entry === undefined || !entries.has(entry)) {
        problems.push(`bin: ${target} is not in the tarball`);
      }
    }
  }
  for (const field of ["publishConfig", "scripts", "devDependencies"]) {
    if (manifest[field] !== undefined) {
      problems.push(`manifest still has ${field}`);
    }
  }
  return problems;
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  const tarball = args[0];
  if (tarball === undefined || args.length !== 1) {
    console.error("Usage: bun scripts/check-tarball.ts <tarball>");
    process.exit(2);
  }
  const problems = checkTarball(tarball);
  if (problems.length > 0) {
    console.error(`TARBALL CHECK FAILED (${tarball}):\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(`tarball check passed: ${tarball}`);
}
