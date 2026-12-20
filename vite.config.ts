import { defineConfig } from "vite-plus";

const bunTests = "**/*[._]{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}".replace(
  /[a-z]/g,
  (letter) => `[${letter}${letter.toUpperCase()}]`,
);

export default defineConfig({
  envDir: false,
  oxc: { include: /\.([cm]?ts|[jt]sx)$/ },
  test: {
    env: { NODE_ENV: process.env["BUN_TEST_CALLER_MODE"] ?? "test" },
    execArgv: ["--no-env-file"],
    include: [bunTests],
    exclude: ["**/node_modules/**", "**/.*/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
