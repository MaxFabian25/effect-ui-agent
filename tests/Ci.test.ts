import { expect, test } from "bun:test";
import { select } from "../scripts/test-ci.js";

test("names the tests that a change can affect", () => {
  expect(select([["M", "README.md"]])).toEqual([
    "tests/Pack.test.ts",
    "package",
  ]);
  expect(select([["M", "tests/Release.test.ts"]])).toEqual([
    "tests/Release.test.ts",
  ]);
  const source = select([["M", "src/testing.ts"]]);
  expect(source).toContain("tests/AutoReveal.test.ts");
  expect(source).toContain("package");
});

test.each([
  ["M", "bun.lock"],
  ["M", ".github/workflows/ci.yml"],
  ["M", "other/Example.spec.ts"],
  ["M", "other\ntests/Release.test.ts"],
  ["D", "tests/Release.test.ts"],
  ["A", "src/new.ts"],
] as const)("runs everything for %s %j", (status, file) => {
  expect(
    select([
      ["M", "README.md"],
      [status, file],
    ]),
  ).toEqual({ everything: `${file} changed (${status})` });
});
