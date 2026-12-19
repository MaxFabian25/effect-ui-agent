#!/usr/bin/env bun
/**
 * Packs effect-ui-agent the way npm will ship it.
 *
 * `bun pm pack` 1.4.5 and `npm pack` 12.2.3 keep the source-first `exports`
 * and ignore `publishConfig`. This script builds, copies the `files` list into
 * a staging folder, writes the published manifest there (publishConfig's
 * `exports`, no lifecycle scripts, no dev dependencies), and packs that folder
 * with Bun.
 *
 * Usage: bun scripts/pack.ts [--out-dir artifacts] [--skip-build]
 * Prints the tarball path and its SHA-256.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Schema } from "effect";

const ROOT = resolve(import.meta.dirname, "..");

const ManifestSchema = Schema.Record(Schema.String, Schema.Unknown);
type Manifest = typeof ManifestSchema.Type;

const PublishConfigSchema = Schema.Struct({
  exports: Schema.Unknown,
});

const FilesSchema = Schema.Array(Schema.String);
const strict = { onExcessProperty: "error" } as const;

// Fields that only matter inside this repository.
const DROPPED_FIELDS = [
  "publishConfig",
  "scripts",
  "devDependencies",
  "overrides",
  "packageManager",
] as const;

/**
 * The manifest npm should see: publishConfig's `exports` replace the
 * source-first ones, and repository-only fields are dropped.
 */
export const publishedManifest = (pkg: Manifest): Manifest => {
  // oxlint-disable-next-line anti-slop/require-excess-property-error -- publishConfig may carry npm fields (access, provenance) beyond exports
  const publishConfig = Schema.decodeUnknownSync(PublishConfigSchema)(
    pkg["publishConfig"],
  );
  const published: Record<string, unknown> = {
    ...pkg,
    exports: publishConfig.exports,
  };
  for (const field of DROPPED_FIELDS) delete published[field];
  return published;
};

const run = (cmd: ReadonlyArray<string>, cwd: string): string => {
  const proc = Bun.spawnSync([...cmd], { cwd, stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) {
    throw new Error(
      `Command failed (${cmd.join(" ")}):\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
    );
  }
  return proc.stdout.toString();
};

export const sha256File = (path: string): string =>
  new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

/** Builds (unless told not to), stages and packs; returns the tarball path. */
export const packTarball = (options: {
  readonly outDir: string;
  readonly build: boolean;
}): string => {
  if (options.build) run(["bun", "run", "build"], ROOT);
  const pkg = Schema.decodeUnknownSync(
    ManifestSchema,
    strict,
  )(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")));
  const files = Schema.decodeUnknownSync(FilesSchema, strict)(pkg["files"]);
  const stage = mkdtempSync(join(tmpdir(), "effect-ui-agent-pack-"));
  try {
    for (const entry of files) {
      cpSync(join(ROOT, entry), join(stage, entry), { recursive: true });
    }
    writeFileSync(
      join(stage, "package.json"),
      `${JSON.stringify(publishedManifest(pkg), null, 2)}\n`,
    );
    const packOut = join(stage, ".pack-out");
    mkdirSync(packOut, { recursive: true });
    const name = run(
      [
        "bun",
        "pm",
        "pack",
        "--ignore-scripts",
        "--quiet",
        "--destination",
        packOut,
      ],
      stage,
    ).trim();
    const filename = name.split("/").pop() ?? name;
    mkdirSync(options.outDir, { recursive: true });
    const destination = resolve(options.outDir, filename);
    // Replace only this archive after packing succeeds; leave other files untouched.
    cpSync(join(packOut, filename), destination, { force: true });
    return destination;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out-dir");
  const outDir = resolve(
    ROOT,
    outIdx === -1 ? "artifacts" : (args[outIdx + 1] ?? "artifacts"),
  );
  const tarball = packTarball({
    outDir,
    build: !args.includes("--skip-build"),
  });
  console.log(tarball);
  console.log(`sha256 ${sha256File(tarball)}`);
}
