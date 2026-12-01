import { describe, expect, it } from "vitest";
import { MODULE_KEYS, type ModuleAccessLevelKey } from "@/lib/access-control/modules";
import { buildCommands } from "./commands";
import type { PalettePermissions } from "./types";
import { parseSlashInput } from "./parse";

function accessAll(level: ModuleAccessLevelKey): PalettePermissions["moduleAccess"] {
  return Object.fromEntries(MODULE_KEYS.map((m) => [m, level])) as PalettePermissions["moduleAccess"];
}

// Come arriva dal layout: resolveEffectiveAccess porta l'owner a "manage".
const owner = buildCommands({
  isOwner: true,
  moduleAccess: accessAll("manage"),
});
const member = buildCommands({
  isOwner: false,
  moduleAccess: accessAll("none"),
});

describe("parseSlashInput", () => {
  it("non è slash se non inizia con /", () => {
    const r = parseSlashInput("acme srl", owner);
    expect(r.isSlash).toBe(false);
    expect(r.command).toBeNull();
  });

  it("riconosce il comando e l'argomento", () => {
    const r = parseSlashInput("/task Compra caffè", owner);
    expect(r.isSlash).toBe(true);
    expect(r.command?.id).toBe("create.task");
    expect(r.arg).toBe("Compra caffè");
  });

  it("keyword senza argomento → arg vuoto", () => {
    const r = parseSlashInput("/nota", owner);
    expect(r.command?.id).toBe("create.note");
    expect(r.arg).toBe("");
  });

  it("nota mappa l'argomento sul campo content", () => {
    const r = parseSlashInput("/nota Ricorda X", owner);
    expect(r.command?.parametric?.field).toBe("content");
    expect(r.arg).toBe("Ricorda X");
  });

  it("keyword sconosciuta → nessun comando", () => {
    const r = parseSlashInput("/pippo qualcosa", owner);
    expect(r.isSlash).toBe(true);
    expect(r.command).toBeNull();
    expect(r.arg).toBe("qualcosa");
  });
});

describe("buildCommands (permessi)", () => {
  it("il member non vede i comandi economici", () => {
    const ids = member.map((c) => c.id);
    expect(ids).not.toContain("create.client");
    expect(ids).not.toContain("create.payment");
    expect(ids).not.toContain("nav./dashboard/fatture");
    expect(ids).toContain("create.task");
    expect(ids).toContain("create.note");
  });

  it("l'owner vede i comandi economici e utenti", () => {
    const ids = owner.map((c) => c.id);
    expect(ids).toContain("create.payment");
    expect(ids).toContain("nav./dashboard/utenti");
  });

  it("un member con override granulare vede solo i comandi del modulo concesso", () => {
    const granular = buildCommands({
      isOwner: false,
      moduleAccess: { ...accessAll("none"), payments: "write" },
    });
    const ids = granular.map((c) => c.id);
    expect(ids).toContain("create.payment");
    expect(ids).not.toContain("create.client");
    expect(ids).not.toContain("nav./dashboard/fatture");
  });
});
