import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Same alias as tsconfig.json ("@/*" -> "./*"), so tests import modules the way the app does.
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  // Component tests (tests/**/*.test.tsx) render JSX. The app compiles it through Next's SWC
  // pipeline, so the test runner needs the same automatic runtime.
  esbuild: { jsx: "automatic" },
  test: {
    // Node by default; a component test opts into a DOM with `// @vitest-environment jsdom`.
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    // #388: unmount whatever a test rendered before the next one starts. Without this, Testing
    // Library's automatic cleanup never registered (see tests/setup.ts), so every mount stayed in
    // `document` for the rest of the file.
    setupFiles: ["./tests/setup.ts"],
  },
});
