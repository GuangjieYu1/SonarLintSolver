import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    globals: true,
    include: ["server/**/*.test.ts", "src/**/*.test.tsx"],
    clearMocks: true
  }
});
