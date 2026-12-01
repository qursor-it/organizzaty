import { describe, expect, it } from "vitest";
import { buildRewritePlan, EXCLUDED_FROM_IMPORT, flushUnknownUserWarnings, rewriteRow, type RewriteContext } from "./import.rewrite";

const orgFk = (table: string) => ({ table, column: "organizationId", references: "Organization" as const });
const fks = [
  orgFk("Client"),
  { table: "Client", column: "createdById", references: "User" as const },
  orgFk("Task"),
  orgFk("Interview"),
  orgFk("FileShare"),
  orgFk("Comment"),
  orgFk("AuditLog"),
  orgFk("TimelineEvent"),
];

function ctx(over: Partial<RewriteContext> = {}): RewriteContext {
  let n = 0;
  return {
    plan: buildRewritePlan(fks),
    organizationId: "org-new",
    userMap: new Map([
      ["local-owner", "real-user"],
      ["u2", "new-u2"],
    ]),
    newToken: () => `tok${String(n++).padStart(29, "0")}`,
    warnings: [],
    ...over,
  };
}

describe("EXCLUDED_FROM_IMPORT", () => {
  it("ha un motivo per ogni tabella richiesta", () => {
    for (const t of ["Subscription", "Plan", "ApiToken", "CollabDoc", "_prisma_migrations", "Membership", "User"]) {
      expect(EXCLUDED_FROM_IMPORT[t]).toBeTruthy();
    }
  });
});

describe("rewriteRow", () => {
  it("riscrive organizationId e colonne utente, a valore intero", () => {
    const r = rewriteRow(
      "Client",
      { organizationId: "default-organization", createdById: "local-owner", name: "local-owner srl" },
      ctx(),
    );
    expect(r).toEqual({ organizationId: "org-new", createdById: "real-user", name: "local-owner srl" });
  });

  it("non tocca testo libero ne' email con local-owner o default-organization", () => {
    const r = rewriteRow(
      "Client",
      {
        organizationId: "default-organization",
        createdById: null,
        notes: "default-organization e local-owner",
        primaryEmail: "local-owner@x.it",
      },
      ctx(),
    );
    expect(r.notes).toBe("default-organization e local-owner");
    expect(r.primaryEmail).toBe("local-owner@x.it");
  });

  it("un utente sconosciuto non si tiene: NULL e conteggio senza valori", () => {
    const c = ctx();
    const r = rewriteRow("Client", { organizationId: "o", createdById: "ghost" }, c);
    rewriteRow("Client", { organizationId: "o", createdById: "ghost2" }, c);
    expect(r.createdById).toBeNull();
    expect(c.unknownCounts).toEqual({ "Client.createdById": 2 });
    flushUnknownUserWarnings(c);
    expect(c.warnings).toEqual(["Client.createdById: 2 riferimenti a utenti non presenti nell'archivio azzerati"]);
  });

  it("colonna NOT NULL con utente sconosciuto: archivio corrotto", () => {
    const c = ctx({ notNull: new Set(["Client.createdById"]) });
    expect(() => rewriteRow("Client", { organizationId: "o", createdById: "ghost" }, c)).toThrow(/corrotto/);
  });

  it("array e JSON: sconosciuti tolti o NULL, gli altri id restano", () => {
    const c = ctx();
    expect(rewriteRow("Interview", { organizationId: "o", interviewerIds: ["u2", "ghost"] }, c).interviewerIds).toEqual(["new-u2"]);
    const r = rewriteRow(
      "AuditLog",
      { organizationId: "o", entityType: "task", entityId: "t", after: { assigneeId: "ghost", taskId: "t9", userIds: ["u2", "ghost"] } },
      c,
    );
    expect(r.after).toEqual({ assigneeId: null, taskId: "t9", userIds: ["new-u2"] });
  });

  it("riscrive gli array elemento per elemento", () => {
    const r = rewriteRow(
      "Interview",
      { organizationId: "o", interviewerIds: ["u2", "local-owner", "x-local-owner"] },
      ctx(),
    );
    expect(r.interviewerIds).toEqual(["new-u2", "real-user"]);
  });

  it("entityType utente o azienda riscrive entityId, gli altri tipi no", () => {
    const c = ctx();
    const row = (entityType: string, entityId: string) => ({ organizationId: "o", entityType, entityId });
    expect(rewriteRow("Comment", row("User", "u2"), c).entityId).toBe("new-u2");
    expect(rewriteRow("Comment", row("Organization", "default-organization"), c).entityId).toBe("org-new");
    expect(rewriteRow("Comment", row("task", "u2"), c).entityId).toBe("u2");
    expect(rewriteRow("Comment", row("client", "default-organization"), c).entityId).toBe("default-organization");
  });

  it("riscrive i JSON per chiave id/*Id/*Ids e non i testi", () => {
    const r = rewriteRow(
      "AuditLog",
      {
        organizationId: "o",
        entityType: "task",
        entityId: "t",
        after: {
          assigneeId: "u2",
          list: [{ userIds: ["local-owner"] }],
          note: "local-owner",
          orgId: "default-organization",
        },
      },
      ctx(),
    );
    expect(r.after).toEqual({
      assigneeId: "new-u2",
      list: [{ userIds: ["real-user"] }],
      note: "local-owner",
      orgId: "org-new",
    });
  });

  it("rigenera i token, diversi e della stessa lunghezza", () => {
    const old = "A".repeat(32);
    const r = rewriteRow("FileShare", { organizationId: "o", publicToken: old }, ctx());
    expect(r.publicToken).not.toBe(old);
    expect((r.publicToken as string).length).toBe(old.length);
  });

  it("espone le colonne con chiave dello storage nel piano", () => {
    const plan = buildRewritePlan(fks);
    expect(plan.Attachment.storageKeyColumns).toEqual(["storageKey"]);
    expect(plan.Subscription).toBeUndefined();
  });
});
