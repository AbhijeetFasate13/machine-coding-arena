import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "questions/**/tests/**/*.test.ts"],
    exclude: ["node_modules", "dist", "questions/.verify/**"],
    pool: "forks",
    testTimeout: 15_000,
    hookTimeout: 15_000,
    reporters: ["default"],
  },
});
