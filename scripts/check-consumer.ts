#!/usr/bin/env bun
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { checkTarball } from "./check-tarball.js";
import { packTarball } from "./pack.js";

const ROOT = resolve(import.meta.dirname, "..");
const PackageJsonSchema = Schema.Record(Schema.String, Schema.Unknown);
const tmpBase = mkdtempSync(join(tmpdir(), "effect-ui-agent-consumer-"));

const run = (cmd: ReadonlyArray<string>, cwd: string) => {
  const proc = Bun.spawnSync([...cmd], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `Command failed (${cmd.join(" ")}):\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
    );
  }
  return proc.stdout.toString();
};

// oxlint-disable-next-line anti-slop/require-excess-property-error -- package.json carries standard npm fields beyond the subset validated here
const rawPkg = Schema.decodeUnknownSync(PackageJsonSchema)(
  JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")),
);
// oxlint-disable-next-line anti-slop/require-excess-property-error -- devDependencies lists every tool; only effect's pin is read here
const effectVersion = Schema.decodeUnknownSync(
  Schema.Struct({ effect: Schema.String }),
)(rawPkg["devDependencies"]).effect;

/** The tarball passed as `--tarball <path>`, or a fresh pack of `dist/`. */
const resolveTarball = (): string => {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    if (!existsSync(resolve(ROOT, "dist/index.js"))) {
      throw new Error(
        "dist/ is missing. Run 'bun run build' before check:consumer.",
      );
    }
    return packTarball({ outDir: join(tmpBase, "pack"), build: false });
  }
  if (args.length === 2 && args[0] === "--tarball" && args[1] !== undefined) {
    return resolve(args[1]);
  }
  throw new Error(
    `Usage: bun scripts/check-consumer.ts [--tarball <path>] (got ${args.length} args)`,
  );
};

try {
  // Verify both the git-install mode (source-first exports) and the exact
  // tarball a release publishes, installed into a fresh project.
  for (const mode of ["git-source", "tarball"] as const) {
    const dir = join(tmpBase, mode);
    const nm = join(dir, "node_modules");
    const pkgDir = join(nm, "effect-ui-agent");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "consumer-smoke", type: "module" }, null, 2),
    );

    if (mode === "tarball") {
      const tarball = resolveTarball();
      const problems = checkTarball(tarball);
      if (problems.length > 0) {
        throw new Error(`Tarball check failed:\n${problems.join("\n")}`);
      }
      run(["bun", "add", tarball, `effect@${effectVersion}`], dir);
      console.log(`INSTALLED:${tarball}`);
    } else {
      mkdirSync(pkgDir, { recursive: true });
      // Simulate github: install where dist/ is absent
      cpSync(resolve(ROOT, "src"), join(pkgDir, "src"), { recursive: true });
      writeFileSync(
        join(pkgDir, "package.json"),
        JSON.stringify(rawPkg, null, 2),
      );
    }

    // Share peer and type deps from the repo so tsc and the smoke file run.
    for (const dep of [
      "effect",
      "@effect",
      "typescript",
      "@types",
      "happy-dom",
    ]) {
      const src = resolve(ROOT, "node_modules", dep);
      if (existsSync(src) && !existsSync(join(nm, dep))) {
        symlinkSync(src, join(nm, dep));
      }
    }

    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            types: ["bun"],
            strict: true,
            exactOptionalPropertyTypes: true,
            noUncheckedIndexedAccess: true,
            skipLibCheck: true,
            noEmit: true,
          },
          include: ["smoke.ts"],
        },
        null,
        2,
      ),
    );

    writeFileSync(
      join(dir, "smoke.ts"),
      `import {
  AgentBridgeService,
  attachTestRoot,
  expose,
  layer,
  type AgentBridge
} from "effect-ui-agent"
import {
  assertActionDiscoverable,
  assertActionNotDiscoverable
} from "effect-ui-agent/testing"

if (
  typeof expose !== "function" ||
  typeof layer !== "function" ||
  typeof attachTestRoot !== "function" ||
  AgentBridgeService === undefined
) {
  throw new Error("effect-ui-agent root exports missing")
}

const mockBridge: Pick<AgentBridge, "snapshot"> = {
  snapshot: () => [
    {
      ref: "/Settings",
      instance: 1,
      component: "Settings",
      label: "Settings",
      state: {},
      actions: [
        {
          name: "save",
          description: "Save settings",
          inputSchema: { type: "object", properties: {} }
        }
      ]
    }
  ]
}

assertActionDiscoverable(mockBridge, { label: "Settings", action: "save" })
assertActionNotDiscoverable(mockBridge, { label: "Settings", action: "delete" })

console.log("CONSUMER_OK:${mode}")
`,
    );

    run([resolve(ROOT, "node_modules/.bin/tsc"), "--noEmit"], dir);
    const out = run(["bun", "smoke.ts"], dir).trim();
    console.log(out);

    // Browser-only bundler consumer: no @types/node, DOM + ES2022 only.
    const browserDir = join(tmpBase, `${mode}-browser`);
    const browserNm = join(browserDir, "node_modules");
    mkdirSync(browserNm, { recursive: true });
    symlinkSync(pkgDir, join(browserNm, "effect-ui-agent"));
    symlinkSync(
      resolve(ROOT, "node_modules/effect"),
      join(browserNm, "effect"),
    );
    writeFileSync(
      join(browserDir, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            types: [],
            strict: true,
            exactOptionalPropertyTypes: true,
            noUncheckedIndexedAccess: true,
            skipLibCheck: true,
            noEmit: true,
          },
          include: ["browser.ts"],
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(browserDir, "browser.ts"),
      `import { expose, layer } from "effect-ui-agent"
import { assertActionDiscoverable } from "effect-ui-agent/testing"

if (typeof expose !== "function" || typeof layer !== "function" || typeof assertActionDiscoverable !== "function") {
  throw new Error("browser exports missing")
}
`,
    );
    run([resolve(ROOT, "node_modules/.bin/tsc"), "--noEmit"], browserDir);
    const builtBrowser = await Bun.build({
      entrypoints: [join(browserDir, "browser.ts")],
      target: "browser",
      format: "esm",
      minify: true,
    });
    if (!builtBrowser.success) {
      throw new Error(
        `Browser bundle failed (${mode}): ${builtBrowser.logs.map((l) => l.message).join("\n")}`,
      );
    }
    console.log(`BROWSER_OK:${mode}`);
  }
} finally {
  rmSync(tmpBase, { recursive: true, force: true });
}
