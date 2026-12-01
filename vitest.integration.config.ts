import "dotenv/config";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Configurazione integration test: richiedono un PostgreSQL reale e partono da
 * un DB pulito (vedi docs/TESTING.md). I file di test si chiamano
 * `*.integration.test.ts`. Nessun parallelismo tra file per evitare conflitti
 * sullo stato del database.
 *
 * Il plugin React serve perché i test dei service importano moduli che
 * arrivano a file .tsx (es. status-badge).
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    globals: true,
    globalSetup: ["./src/tests/integration/check-ci-database.ts"],
    include: ["src/**/*.integration.test.ts", "scripts/db/**/*.integration.test.ts"],
    setupFiles: ["./src/tests/integration/no-external-services.ts"],
    fileParallelism: false,
    exclude: ["**/node_modules/**", "**/.next/**", "src/generated/**"],
  },
});
