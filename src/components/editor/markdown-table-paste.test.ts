import { describe, expect, it } from "vitest";
import { containsMarkdownTable } from "./markdown-table-paste";

describe("containsMarkdownTable", () => {
  it.each([
    ["tabella con pipe ai bordi", "| a | b |\n|---|---|\n| 1 | 2 |", true],
    ["tabella senza pipe ai bordi, allineamenti", "a | b\n:-- | --:\n1 | 2", true],
    ["tabella dentro altro testo", "Riepilogo:\n\n| voce | ore |\n| --- | --- |\n| design | 4 |\n\nFine.", true],
    ["riga singola con pipe", "| a | b |", false],
    ["pipe senza riga separatrice", "| a | b |\n| 1 | 2 |", false],
    ["titolo setext sotto una riga con pipe", "a | b\n---", false],
    ["tabella dentro un code fence", "```\n| a | b |\n|---|---|\n```", false],
  ])("%s → %s", (_label, text, expected) => {
    expect(containsMarkdownTable(text)).toBe(expected);
  });
});
