import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    // Tests share one Postgres database and truncate between each test, so
    // files must not run concurrently against it.
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
