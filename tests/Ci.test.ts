import { expect, test } from "bun:test";
import { changedFiles, selectedTests } from "../scripts/test-ci.js";

test("selects changed tests and Pack.test.ts for package docs", () => {
  expect(selectedTests(["README.md", "tests/AutoReveal.test.ts"])).toEqual([
    "tests/Pack.test.ts",
    "tests/AutoReveal.test.ts",
  ]);
  expect(selectedTests(["tests/Release.test.ts"])).toEqual([
    "tests/Release.test.ts",
  ]);
});

test("runs everything without usable history or when source or config changes", () => {
  expect(selectedTests(changedFiles(undefined))).toBeUndefined();
  expect(selectedTests(changedFiles("0".repeat(40)))).toBeUndefined();
  expect(selectedTests([])).toBeUndefined();
  for (const file of [
    "src/testing.ts",
    "bun.lock",
    "other/Example.spec.ts",
    "other\ntests/Release.test.ts",
  ]) {
    expect(selectedTests(["README.md", file])).toBeUndefined();
  }
});
