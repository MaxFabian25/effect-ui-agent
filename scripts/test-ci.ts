import { $ } from "bun";
import { execFileSync } from "node:child_process";

export const changedFiles = (base: string | undefined) => {
  if (!base || !/^[0-9a-f]{40}$/.test(base)) return;
  try {
    const diff = execFileSync(
      "git",
      ["diff", "--name-status", "-z", "--no-renames", base, "HEAD", "--"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const fields = diff.split("\0");
    if (fields.pop() !== "" || fields.length === 0) return;
    const files: string[] = [];
    for (let i = 0; i < fields.length; i += 2) {
      const file = fields[i + 1];
      if (!file || fields[i] !== "M") return;
      files.push(file);
    }
    return files;
  } catch {
    return;
  }
};

export const relatedSources = (files: readonly string[] | undefined) => {
  if (!files?.length) return;
  const sources = new Set<string>();
  for (const path of files) {
    if (
      /^(?:src\/(?:AgentBridge|index|testing)\.ts|README\.md|AGENTS\.md|LICENSE)$/.test(
        path,
      )
    ) {
      // Pack reads the built package and its documents, outside the import graph.
      sources.add("tests/Pack.test.ts");
    } else if (
      !/^tests\/(?:[A-Za-z0-9]+\.test|fixtures\/ProjectSettings)\.ts$/.test(
        path,
      )
    ) {
      return;
    }
    sources.add(path);
  }
  return [...sources];
};

if (import.meta.main) {
  const sources = relatedSources(changedFiles(Bun.argv[2]));
  await $`bun run build`;
  if (sources) {
    await $`bun run test --related ${sources}`;
  } else {
    await $`bun run test`;
  }
  const output = await $`bun run pack --skip-build`.text();
  const tarball = output.split("\n")[0];
  if (!tarball) throw new Error("Pack did not report a tarball.");
  await $`bun run check:tarball ${tarball}`;
  await $`bun run check:consumer --tarball ${tarball}`;
}
