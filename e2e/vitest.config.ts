import { defineConfig } from "vitest/config";

// Tests on a real Sowel with a real InfluxDB (Docker). Slow and needing Docker,
// so never part of `npm test`: run them with `npm run test:e2e`.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["e2e/**/*.e2e.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
