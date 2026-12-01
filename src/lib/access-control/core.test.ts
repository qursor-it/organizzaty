import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import { MODULE_KEYS } from "./modules";
import {
  assertCanAccessItem,
  canAccessItem,
  hasModuleAccess,
  isModuleDisabled,
  isModuleInPlan,
  LEVEL_RANK,
  resolveEffectiveAccess,
  toModuleAccessMap,
  type AuthUser,
} from "./core";

const owner: AuthUser = { id: "u_owner", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "u_admin", role: Role.admin, isActive: true };
const member: AuthUser = { id: "u_member", role: Role.member, isActive: true };

describe("hasModuleAccess", () => {
  it("owner bypassa sempre, indipendentemente dalla tabella", () => {
    expect(hasModuleAccess(owner, "money", "manage")).toBe(true);
    expect(hasModuleAccess({ ...owner, moduleAccess: { money: "none" } }, "money", "manage")).toBe(
      true,
    );
  });

  it("un modulo fuori dalla fascia e' negato anche all'owner", () => {
    const inFascia = { ...owner, planModules: ["clients"] as const };
    expect(hasModuleAccess(inFascia, "clients", "manage")).toBe(true);
    expect(hasModuleAccess(inFascia, "money", "read")).toBe(false);
    expect(resolveEffectiveAccess(inFascia).money).toBe("none");
    expect(resolveEffectiveAccess(inFascia).clients).toBe("manage");
  });

  it("un modulo spento dall'azienda e' negato anche all'owner", () => {
    const spento = { ...owner, disabledModules: ["leads"] as const };
    expect(hasModuleAccess(spento, "leads", "read")).toBe(false);
    expect(hasModuleAccess(spento, "clients", "manage")).toBe(true);
    expect(resolveEffectiveAccess(spento).leads).toBe("none");
    expect(isModuleDisabled(spento, "leads")).toBe(true);
  });

  it("planModules assente o null = tutti i moduli", () => {
    expect(hasModuleAccess(owner, "money", "manage")).toBe(true);
    expect(hasModuleAccess({ ...owner, planModules: null }, "money", "manage")).toBe(true);
    expect(isModuleInPlan(undefined, "money")).toBe(true);
    expect(isModuleInPlan(null, "money")).toBe(true);
    expect(isModuleInPlan([], "money")).toBe(false);
  });

  it("un utente disattivato non ha mai accesso, owner incluso", () => {
    expect(hasModuleAccess({ ...admin, isActive: false }, "clients", "read")).toBe(false);
    expect(hasModuleAccess({ ...owner, isActive: false }, "clients", "read")).toBe(false);
  });

  // I valori di default per (ruolo, modulo) sono la responsabilità di
  // defaults.test.ts (fuori scope qui): questi casi esercitano solo la
  // RISOLUZIONE del livello in hasModuleAccess (riga esplicita vs default,
  // confronto di rank), non le singole cifre della tabella dei default.
  it("risoluzione del livello: default per ruolo, riga esplicita, ordinamento del rank", () => {
    const casi = [
      ["admin senza riga esplicita usa il default per ruolo (manage)", admin, "clients", "manage", true],
      ["member senza riga esplicita usa il default per ruolo (read)", member, "clients", "read", true],
      ["member non supera il proprio default (read < write)", member, "clients", "write", false],
      ["member su un modulo col default 'none' (money)", member, "money", "read", false],
      ["riga esplicita sovrascrive il default (money:write)", { ...member, moduleAccess: { money: "write" } }, "money", "write", true],
      ["riga esplicita rispetta comunque il rank (write < manage)", { ...member, moduleAccess: { money: "write" } }, "money", "manage", false],
      ["ordinamento rank: write >= none", { ...member, moduleAccess: { tasks: "write" } }, "tasks", "none", true],
      ["ordinamento rank: write >= read", { ...member, moduleAccess: { tasks: "write" } }, "tasks", "read", true],
      ["ordinamento rank: write >= write", { ...member, moduleAccess: { tasks: "write" } }, "tasks", "write", true],
      ["ordinamento rank: write < manage", { ...member, moduleAccess: { tasks: "write" } }, "tasks", "manage", false],
    ] as const;
    for (const [label, user, module, level, expected] of casi) {
      expect(hasModuleAccess(user, module, level), label).toBe(expected);
    }
  });

  it("LEVEL_RANK è coerente con l'ordinamento atteso", () => {
    expect(LEVEL_RANK.none).toBeLessThan(LEVEL_RANK.read);
    expect(LEVEL_RANK.read).toBeLessThan(LEVEL_RANK.write);
    expect(LEVEL_RANK.write).toBeLessThan(LEVEL_RANK.manage);
  });
});

describe("canAccessItem", () => {
  it("manage bypassa sempre un item privato altrui", () => {
    const managerAdmin: AuthUser = { ...admin, moduleAccess: { tasks: "manage" } };
    const item = { ownerId: "someone-else", isPrivate: true };
    expect(canAccessItem(managerAdmin, "tasks", item, "read")).toBe(true);
  });

  // Il service account del connettore ha `tasks: manage` perché gli serve per
  // ASSEGNARE, e quel livello portava con sé anche la lettura dei task privati
  // di chiunque: due cose diverse, che il flag separa.
  it("un account macchina non eredita il bypass di manage sulla privacy per-item", () => {
    const connettore: AuthUser = {
      id: "u_connettore",
      role: Role.member,
      isActive: true,
      isServiceAccount: true,
      moduleAccess: { tasks: "manage" },
    };
    expect(canAccessItem(connettore, "tasks", { ownerId: "altri", isPrivate: true })).toBe(false);
    // I propri e i pubblici restano suoi, e il livello manage resta intatto.
    expect(canAccessItem(connettore, "tasks", { ownerId: connettore.id, isPrivate: true })).toBe(true);
    expect(canAccessItem(connettore, "tasks", { ownerId: "altri", isPrivate: false })).toBe(true);
    expect(hasModuleAccess(connettore, "tasks", "manage")).toBe(true);
  });

  // Con un token personale l'attore è una persona vera, non un account
  // macchina: senza questa regola un owner che collega Claude Code gli
  // darebbe da leggere il lavoro privato di tutti.
  it("nemmeno un owner vede gli item privati altrui quando passa dal connettore", () => {
    const daConnettore: AuthUser = { ...owner, via: "mcp" };
    const item = { ownerId: "altri", isPrivate: true };
    expect(canAccessItem(owner, "tasks", item)).toBe(true);
    expect(canAccessItem(daConnettore, "tasks", item)).toBe(false);
    // Dal browser o dalle API lo stesso owner continua a vederli.
    expect(canAccessItem({ ...owner, via: "ui" }, "tasks", item)).toBe(true);
    expect(canAccessItem({ ...owner, via: "api" }, "tasks", item)).toBe(true);
  });

  it("un item privato altrui assegnato all'account macchina resta visibile", () => {
    const connettore: AuthUser = {
      id: "u_connettore",
      role: Role.member,
      isActive: true,
      isServiceAccount: true,
      moduleAccess: { tasks: "manage" },
    };
    const item = { ownerId: "altri", assignedToId: connettore.id, isPrivate: true };
    expect(canAccessItem(connettore, "tasks", item)).toBe(true);
  });

  it("item privato: visibile solo a owner/assignee senza manage", () => {
    const item = { ownerId: member.id, isPrivate: true };
    expect(canAccessItem(member, "tasks", item, "read")).toBe(true);

    const otherMember: AuthUser = { id: "u_other", role: Role.member, isActive: true };
    expect(canAccessItem(otherMember, "tasks", item, "read")).toBe(false);
  });

  it("item privato assegnato: visibile anche all'assignee", () => {
    const item = { ownerId: member.id, assignedToId: "u_assignee", isPrivate: true };
    const assignee: AuthUser = { id: "u_assignee", role: Role.member, isActive: true };
    expect(canAccessItem(assignee, "tasks", item, "read")).toBe(true);
  });

  it("item non privato ricade sul semplice controllo di modulo", () => {
    const item = { ownerId: "qualcun-altro", isPrivate: false };
    expect(canAccessItem(member, "tasks", item, "read")).toBe(true); // default member su tasks = write >= read
    expect(canAccessItem(member, "money", item, "read")).toBe(false); // default member su money = none
  });

  it("adatta correttamente item con solo authorId mappato su ownerId (caso Comment)", () => {
    const comment: { authorId: string | null } = { authorId: "u_author" };
    const author: AuthUser = { id: "u_author", role: Role.member, isActive: true };
    const stranger: AuthUser = { id: "u_stranger", role: Role.member, isActive: true };

    const asOwnable = (c: { authorId: string | null }) => ({ ownerId: c.authorId });

    // Senza isPrivate, chiunque con "write" sul modulo può — è la logica creator-or-manage
    // usata dai moduli collaborativi (delete = manage OR owner del proprio item).
    expect(canAccessItem(author, "comments", asOwnable(comment), "write")).toBe(true);
    expect(canAccessItem(stranger, "comments", asOwnable(comment), "write")).toBe(true);
  });
});

describe("assertCanAccessItem", () => {
  it("non lancia se l'accesso è consentito", () => {
    const item = { ownerId: member.id, isPrivate: true };
    expect(() => assertCanAccessItem(member, "tasks", item)).not.toThrow();
  });

  it("lancia NotFoundError per un item privato negato (nasconde l'esistenza)", () => {
    const item = { ownerId: "qualcun-altro", isPrivate: true };
    expect(() => assertCanAccessItem(member, "tasks", item)).toThrow(NotFoundError);
  });

  it("lancia PermissionDeniedError quando il diniego non è per privacy", () => {
    const item = { ownerId: "qualcun-altro", isPrivate: false };
    expect(() => assertCanAccessItem(member, "money", item)).toThrow(PermissionDeniedError);
  });

  it("hideAsNotFound: false forza PermissionDeniedError anche per item privati", () => {
    const item = { ownerId: "qualcun-altro", isPrivate: true };
    expect(() =>
      assertCanAccessItem(member, "tasks", item, { hideAsNotFound: false }),
    ).toThrow(PermissionDeniedError);
  });
});

describe("toModuleAccessMap", () => {
  it("converte le righe DB in una mappa module -> level; righe vuote producono una mappa vuota", () => {
    const map = toModuleAccessMap([
      { module: "money", level: "write" },
      { module: "clients", level: "manage" },
    ]);
    expect(map).toEqual({ money: "write", clients: "manage" });
    expect(toModuleAccessMap([])).toEqual({});
  });
});

describe("resolveEffectiveAccess", () => {
  it("risolve 'manage' su ogni modulo per l'owner, a prescindere dalla tabella", () => {
    const access = resolveEffectiveAccess({ ...owner, moduleAccess: { money: "none" } });
    for (const key of MODULE_KEYS) {
      expect(access[key]).toBe("manage");
    }
  });

  it("per un utente non-owner ricalca i default/override per modulo", () => {
    const access = resolveEffectiveAccess(member);
    expect(access.clients).toBe("read"); // default member
    expect(access.money).toBe("none"); // default member

    const withOverride = resolveEffectiveAccess({ ...member, moduleAccess: { money: "write" } });
    expect(withOverride.money).toBe("write");
  });
});
