// Prints the names in `.effect-tests.json` that the changes since $BASE_SHA can
// affect. After a push to main, the planted faults wait for the daily run,
// unless everything has to run.
import { execFileSync } from "node:child_process";
import { Config, Console, Effect } from "effect";

const FAULTS = "verify:faults";
const ALL = [...new Bun.Glob("tests/**/*.test.ts").scanSync(".")].sort();

type Rows = ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]>;

const PACKAGE = "package";

/** The first row that fits a file names its tests. A file without a row runs everything. */
const DOCUMENTS: Rows = [
  // No test reads these.
  [/^CHANGELOG\.md$|^\.vscode\/|^\.github\/dependabot\.yml$/u, []],
];
const CODE: Rows = [
  // The package holds these.
  [/^(?:README\.md|AGENTS\.md|LICENSE)$/u, ["tests/Pack.test.ts", PACKAGE]],
  [/^src\/\w+\.ts$/u, [...ALL, PACKAGE, FAULTS]],
  [/^tests\/fixtures\/\w+\.ts$/u, ALL],
  [/^scripts\/check-release-tag\.ts$/u, ["tests/Release.test.ts"]],
  [
    /^scripts\/(?:pack|check-tarball|check-consumer)\.ts$/u,
    ["tests/Pack.test.ts", PACKAGE],
  ],
  [/^scripts\/verify-faults\.ts$/u, [FAULTS]],
];
// The planted faults check only src/.
const ownTest = (file: string) => (ALL.includes(file) ? [file] : undefined);

const testsOf = (status: string, file: string) => {
  const documents = DOCUMENTS.find(([files]) => files.test(file));
  if (documents !== undefined) return documents[1];
  // Git still names a deleted file, and a new one can change what a test finds.
  if (status !== "M") return undefined;
  return CODE.find(([files]) => files.test(file))?.[1] ?? ownTest(file);
};

type Selection = ReadonlyArray<string> | { readonly everything: string };

/** Each change is Git's letter for it and the file. */
export const select = (
  changes: ReadonlyArray<readonly [status: string, file: string]>,
  event: string,
): Selection => {
  const names = new Set<string>();
  for (const [status, file] of changes) {
    const tests = testsOf(status, file);
    if (tests === undefined) {
      return { everything: `${file} changed (${status})` };
    }
    for (const test of tests) names.add(test);
  }
  if (event === "push") names.delete(FAULTS);
  return [...names];
};

const main = Effect.gen(function* () {
  const base = yield* Config.String("BASE_SHA");
  const event = yield* Config.String("GITHUB_EVENT_NAME").pipe(
    Config.withDefault("pull_request"),
  );
  const diff = execFileSync(
    "git",
    ["diff", "--name-status", "--no-renames", "--no-ext-diff", "-z", base],
    { encoding: "utf8" },
  ).split("\0");
  const changes: Array<readonly [string, string]> = [];
  for (let i = 0; i < diff.length - 1; i += 2) {
    changes.push([diff[i] ?? "", diff[i + 1] ?? ""]);
  }
  yield* Console.log(JSON.stringify(select(changes, event)));
});

if (import.meta.main) await Effect.runPromise(main);
