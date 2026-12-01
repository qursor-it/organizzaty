import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Configurazione unit test (Vitest).
 * Gli integration test (PostgreSQL reale) usano vitest.integration.config.ts.
 * Il plugin React serve per i test componente (.test.tsx) con JSX.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    globals: true,
    // Il rate limit usa Postgres; negli unit test niente database (si prova a parte, nell'integration).
    env: { RATE_LIMIT_STORE: "memory" },
    // Stub di window.matchMedia per i test componente (jsdom non ce l'ha e
    // useIsMobile lo interroga); no-op nei test in ambiente node.
    setupFiles: ["src/tests/setup-dom.ts"],
    // `services/**`: i sidecar (collab, pdf) non sono nel grafo di `src/` ma
    // hanno logica di sicurezza propria da provare (es. services/pdf/auth.ts).
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "services/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "src/generated/**",
      "**/*.integration.test.ts",
      "**/*.e2e.test.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "json-summary"],
      reportsDirectory: "coverage",
      include: ["src/modules/**/*.ts", "src/lib/**/*.ts"],
      exclude: [
        "src/generated/**",
        "**/*.test.ts",
        "**/*.test.tsx",
        "**/*.integration.test.ts",
        "**/*.property.test.ts",
        "**/*.types.ts",
        "src/tests/**",
      ],
      thresholds: {
        statements: 58,
        branches: 55,
        functions: 48,
        lines: 60,
      },
    },
  },
});
