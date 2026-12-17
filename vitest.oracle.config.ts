import { defineConfig } from "vitest/config";

// The oracle lane only (ADR GEN-006). Every other test runs on bun test.
export default defineConfig({
  test: { include: ["oracles/**/*.oracle.ts"] },
});
