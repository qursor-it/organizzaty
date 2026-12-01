import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

/** Prima istruzione = direttiva "use client" (dopo eventuali commenti). */
function isClientComponent(source: string): boolean {
  const body = source.replace(/^\uFEFF/, "").replace(/^(\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, "");
  return /^["']use client["']/.test(body);
}

describe("edition.ts e componenti client", () => {
  it("nessun componente client importa @/lib/edition (nel browser hasFeature risponderebbe false)", () => {
    const offenders = sourceFiles("src").filter((file) => {
      const source = readFileSync(file, "utf8");
      return (
        isClientComponent(source) &&
        /from\s+["'](@\/lib\/edition|\.{1,2}\/(?:[\w-]+\/)*edition)["']/.test(source)
      );
    });
    expect(offenders, `Componenti client che importano edition: ${offenders.join(", ")}`).toEqual([]);
  });
});
