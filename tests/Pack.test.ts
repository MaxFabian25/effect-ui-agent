import { describe, expect, it } from "bun:test";
import { Schema } from "effect";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkTarball } from "../scripts/check-tarball.js";
import { packTarball, publishedManifest } from "../scripts/pack.js";

const ROOT = resolve(import.meta.dirname, "..");
const repoManifest = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.Unknown),
  { onExcessProperty: "error" },
)(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")));

/** Every string leaf of an exports value. */
const leaves = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(leaves)
      : [];

const withTmp = <A>(f: (dir: string) => A): A => {
  const dir = mkdtempSync(join(tmpdir(), "effect-ui-agent-packtest-"));
  try {
    return f(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Packs `files` and `manifest` with `bun pm pack`, as the pack step does. */
const packFolder = (
  dir: string,
  manifest: Record<string, unknown>,
  files: Readonly<Record<string, string>>,
): string => {
  const stage = join(dir, "stage");
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(stage, path, ".."), { recursive: true });
    writeFileSync(join(stage, path), content);
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify(manifest));
  const proc = Bun.spawnSync(
    ["bun", "pm", "pack", "--ignore-scripts", "--quiet", "--destination", dir],
    { cwd: stage },
  );
  expect(proc.exitCode).toBe(0);
  return join(dir, proc.stdout.toString().trim().split("/").pop() ?? "");
};

describe("published manifest", () => {
  it("points every exports target at dist/ and drops repository-only fields", () => {
    const published = publishedManifest(repoManifest);
    const targets = leaves(published["exports"]);
    expect(targets).toEqual([
      "./dist/index.d.ts",
      "./dist/index.js",
      "./dist/testing.d.ts",
      "./dist/testing.js",
    ]);
    for (const field of [
      "publishConfig",
      "scripts",
      "devDependencies",
      "overrides",
      "packageManager",
    ]) {
      expect({ field, value: published[field] }).toEqual({
        field,
        value: undefined,
      });
    }
    expect(published["peerDependencies"]).toEqual(
      repoManifest["peerDependencies"],
    );
    expect(published["version"]).toBe(repoManifest["version"]);
  });

  it("preserves unrelated archives in the output directory when packing", () => {
    withTmp((dir) => {
      const unrelatedPath = join(dir, "unrelated-1.0.0.tgz");
      const sentinel = Buffer.from("unrelated-archive-bytes\n");
      writeFileSync(unrelatedPath, sentinel);
      const tarball = packTarball({
        outDir: dir,
        build: !existsSync(join(ROOT, "dist/index.js")),
      });
      expect(readFileSync(unrelatedPath)).toEqual(sentinel);
      expect(checkTarball(tarball)).toEqual([]);
    });
  });
});

describe("tarball check", () => {
  const files = {
    "dist/index.js": "export {}\n",
    "dist/index.d.ts": "export {}\n",
    "dist/testing.js": "export {}\n",
    "dist/testing.d.ts": "export {}\n",
  };
  const base = {
    name: "probe-agent",
    version: "0.1.0",
    files: ["dist"],
  };

  it("passes a tarball whose manifest points only at files inside it", () => {
    withTmp((dir) => {
      const tarball = packFolder(
        dir,
        {
          ...base,
          exports: {
            ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
            "./testing": {
              types: "./dist/testing.d.ts",
              import: "./dist/testing.js",
            },
          },
        },
        files,
      );
      expect(checkTarball(tarball)).toEqual([]);
    });
  });

  it("fails when exports or bin targets escape the package root", () => {
    withTmp((dir) => {
      const packageDir = join(dir, "package");
      mkdirSync(join(packageDir, "dist"), { recursive: true });
      writeFileSync(
        join(packageDir, "package.json"),
        JSON.stringify({
          ...base,
          exports: {
            ".": "../evil.js",
            "./absolute": "/dist/index.js",
            "./reentry": "../package/dist/index.js",
          },
          bin: "../evil.js",
        }),
      );
      writeFileSync(join(packageDir, "dist/index.js"), "export {}\n");
      writeFileSync(join(dir, "evil.js"), "outside\n");
      const tarball = join(dir, "probe.tgz");
      const proc = Bun.spawnSync(
        ["tar", "-czf", tarball, "-C", dir, "package", "evil.js"],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(proc.exitCode).toBe(0);
      expect(checkTarball(tarball)).toEqual([
        "exports: ../evil.js is not in the tarball",
        "exports: /dist/index.js is not in the tarball",
        "exports: ../package/dist/index.js is not in the tarball",
        "bin: ../evil.js is not in the tarball",
      ]);
    });
  });

  it("fails when any exports target is missing from the tarball", () => {
    withTmp((dir) => {
      const tarball = packFolder(
        dir,
        {
          ...base,
          exports: {
            ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
            "./testing": {
              types: "./dist/testing.d.ts",
              import: "./dist/missing.js",
            },
          },
        },
        files,
      );
      expect(checkTarball(tarball)).toEqual([
        "exports: ./dist/missing.js is not in the tarball",
      ]);
    });
  });

  it("fails a tarball packed without the manifest rewrite, naming each missing target", () => {
    withTmp((dir) => {
      const tarball = packFolder(
        dir,
        {
          ...base,
          exports: {
            ".": {
              types: "./src/index.ts",
              import: "./src/index.ts",
              default: "./dist/index.js",
            },
            "./testing": {
              types: "./src/testing.ts",
              import: "./src/testing.ts",
              default: "./dist/testing.js",
            },
          },
          scripts: { prepare: "echo prepare" },
          devDependencies: { typescript: "7.0.2" },
          publishConfig: {
            exports: {
              ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
            },
          },
        },
        files,
      );
      expect(checkTarball(tarball)).toEqual([
        "exports: ./src/index.ts is not in the tarball",
        "exports: ./src/index.ts is not in the tarball",
        "exports: ./src/testing.ts is not in the tarball",
        "exports: ./src/testing.ts is not in the tarball",
        "manifest still has publishConfig",
        "manifest still has scripts",
        "manifest still has devDependencies",
      ]);
    });
  });
});
