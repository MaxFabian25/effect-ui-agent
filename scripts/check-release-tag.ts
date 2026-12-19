#!/usr/bin/env bun
/**
 * Refuses a release tag that differs from package.json's version.
 *
 * Usage: bun scripts/check-release-tag.ts <tag>   (for example v0.1.0)
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Schema } from "effect";

const ROOT = resolve(import.meta.dirname, "..");

/** An error message when `tag` is not `v<version>`, otherwise undefined. */
export const releaseTagProblem = (
  tag: string,
  version: string,
): string | undefined =>
  tag === `v${version}`
    ? undefined
    : `Tag ${tag} does not match package.json version ${version}; tag v${version} instead.`;

if (import.meta.main) {
  const tag = process.argv[2];
  if (tag === undefined) {
    console.error("Usage: bun scripts/check-release-tag.ts <tag>");
    process.exit(2);
  }
  // oxlint-disable-next-line anti-slop/require-excess-property-error -- package.json carries every npm field; only version is read here
  const { version } = Schema.decodeUnknownSync(
    Schema.Struct({ version: Schema.String }),
  )(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")));
  const problem = releaseTagProblem(tag, version);
  if (problem !== undefined) {
    console.error(`::error::${problem}`);
    process.exit(1);
  }
  console.log(`Tag ${tag} matches package.json ${version}.`);
}
