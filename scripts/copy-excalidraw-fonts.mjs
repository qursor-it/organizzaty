#!/usr/bin/env node
import { cpSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const dist = resolve(root, "node_modules/@excalidraw/excalidraw/dist/prod");
const src = resolve(dist, "fonts");
const dest = resolve(root, "public/fonts");

if (!existsSync(src)) {
  console.log("[copy-excalidraw-fonts] @excalidraw/excalidraw not installed, skipping.");
  process.exit(0);
}

cpSync(src, dest, { recursive: true, force: true });
// Anche il CSS: l'export "./index.css" del pacchetto ha solo condizioni
// development/production, che Turbopack non risolve — lo serviamo da public/
// e lo carichiamo a runtime con un <link> (vedi canvas-collab-editor.tsx).
cpSync(resolve(dist, "index.css"), resolve(root, "public/excalidraw.css"), { force: true });
console.log("[copy-excalidraw-fonts] Copied Excalidraw fonts + CSS to public/");
