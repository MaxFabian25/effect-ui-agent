import { expect, test } from "bun:test";
import { select } from "../scripts/test-ci.js";

test("names the tests that a change can affect", () => {
  expect(select([["M", "README.md"]], "pull_request")).toEqual([
    "tests/Pack.test.ts",
    "package",
  ]);
  expect(select([["M", "tests/Release.test.ts"]], "pull_request")).toEqual([
    "tests/Release.test.ts",
  ]);
  const source = select([["M", "src/testing.ts"]], "pull_request");
  expect(source).toContain("tests/AutoReveal.test.ts");
  expect(source).toContain("package");
  expect(source).toContain("verify:faults");
});

test("leaves the planted faults of a push to the daily run", () => {
  const source = select([["M", "src/testing.ts"]], "push");
  expect(source).toContain("tests/AutoReveal.test.ts");
  expect(source).not.toContain("verify:faults");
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
    select(
      [
        ["M", "README.md"],
        [status, file],
      ],
      "push",
    ),
  ).toEqual({ everything: `${file} changed (${status})` });
});
