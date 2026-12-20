import { expect, test } from "vite-plus/test";
import { changedFiles, relatedSources } from "../scripts/test-ci.js";

test("selects changed tests and the consumers of changed imports", () => {
  const change = ["src/testing.ts", "tests/AutoReveal.test.ts"];
  expect(relatedSources(change)).toEqual(["tests/Pack.test.ts", ...change]);
  expect(relatedSources(["tests/Release.test.ts"])).toEqual([
    "tests/Release.test.ts",
  ]);
});

test("runs everything without usable history or when any input is unknown", () => {
  expect(relatedSources(changedFiles(undefined))).toBeUndefined();
  expect(relatedSources(changedFiles("0".repeat(40)))).toBeUndefined();
  expect(relatedSources([])).toBeUndefined();
  for (const file of [
    "vite.config.ts",
    "bun.lock",
    "other/Example.spec.ts",
    "other\ntests/Release.test.ts",
  ]) {
    expect(relatedSources(["src/testing.ts", file])).toBeUndefined();
  }
});
