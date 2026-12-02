import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["e2e/**/*.test.ts"], testTimeout: 180000, hookTimeout: 60000, fileParallelism: false }
});
