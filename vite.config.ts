import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    dir: "tests",
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
