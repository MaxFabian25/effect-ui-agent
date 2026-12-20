import { spawn } from "bun";

// Defer Bun's file loading and preloads to the test workers.
const mode = process.env["NODE_ENV"] ?? "test";
const args = Bun.argv.slice(2);
const command =
  args[0] === "--related"
    ? ["related", "--run", ...args.slice(1)]
    : ["run", ...args];
const tests = spawn([process.execPath, "--bun", "vp", "test", ...command], {
  env: {
    ...process.env,
    BUN_TEST_CALLER_MODE: mode,
    BUN_TEST_OPTIONS:
      process.env["BUN_TEST_OPTIONS"] || process.env["BUN_OPTIONS"],
    BUN_OPTIONS: "--no-env-file",
    NODE_ENV: mode,
  },
  stdio: ["inherit", "inherit", "inherit"],
});
process.exitCode = await tests.exited;
