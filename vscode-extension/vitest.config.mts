import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["../scripts/memory-cap.mjs"],
    include: ["tests/**/*.test.ts", "tests/**/*.spec.ts"],
    exclude: ["node_modules", "dist"],
  },
});
