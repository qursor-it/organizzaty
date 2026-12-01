import { describe, expect, it } from "vitest";
import { PERSONAL_COLUMNS, PRIVACY_RULES } from "../exports/export.privacy";
import { MEMBER_EXIT_APPLY_ORDER, MEMBER_EXIT_RULES, exitPhase, orderedExitRules } from "./member-exit.rules";

const ACTIONS = ["keep", "erase", "export_erase", "null_side", "anonymize", "transfer"];

/** Elenco scritto a mano: ogni voce NON keep del registro e la sua azione. Una voce nuova senza decisione qui fa fallire. */
const EXPECTED_ACTIONS: Record<string, string> = {
  // classe A: righe di sua proprieta'
  Notification: "erase",
  ApiToken: "erase",
  EmailAccount: "erase",
  Note: "export_erase",
  NoteFolder: "export_erase",
  FileFolder: "export_erase",
  Communication: "export_erase",
  PersonalClient: "export_erase",
  PersonalInvoice: "export_erase",
  PersonalTaxPayment: "export_erase",
  MoneyAccount: "export_erase",
  MoneyMovement: "export_erase",
  // task e Kanban privati
  Task: "export_erase",
  Activity: "export_erase",
  "Task.ownerId": "transfer",
  KanbanWorkspace: "export_erase",
  // figli
  "Note/NoteTask": "export_erase",
  "Note/Attachment": "export_erase",
  "Note/AuditLog": "export_erase",
  "Note/Comment": "export_erase",
  "Note/TimelineEvent": "export_erase",
  "Note/TagAssignment": "export_erase",
  "Note/CollabDoc": "export_erase",
  "NoteFolder/AuditLog": "export_erase",
  "FileFolder/Attachment": "export_erase",
  "FileFolder/AuditLog": "export_erase",
  "PersonalClient/PersonalInvoice": "export_erase",
  "PersonalClient/AuditLog": "export_erase",
  "PersonalInvoice/AuditLog": "export_erase",
  "PersonalTaxPayment/AuditLog": "export_erase",
  "MoneyAccount/AuditLog": "export_erase",
  "MoneyMovement/AuditLog": "export_erase",
  "KanbanWorkspace/KanbanColumn": "export_erase",
  "KanbanWorkspace/AuditLog": "export_erase",
  "Task/Subtask": "export_erase",
  "Task/TaskTimeEntry": "export_erase",
  "Task/NoteTask": "export_erase",
  "Task/Attachment": "export_erase",
  "Task/AuditLog": "export_erase",
  "Task/Comment": "export_erase",
  "Task/TimelineEvent": "export_erase",
  "Task/TagAssignment": "export_erase",
  "Communication/Attachment": "export_erase",
  "Communication/AuditLog": "export_erase",
  "Communication/Comment": "export_erase",
  "Communication/TimelineEvent": "export_erase",
  "Communication/TagAssignment": "export_erase",
  "EmailAccount/AuditLog": "erase",
  "ApiToken/AuditLog": "erase",
  // colonne: si azzera il solo riferimento
  "MoneyMovement.fromAccountId": "null_side",
  "MoneyMovement.toAccountId": "null_side",
  "MoneyMovement.personalInvoiceId": "null_side",
  "Expense.paidFromAccountId": "null_side",
  "Note.allowedViewerIds": "null_side",
  "NoteFolder.allowedViewerIds": "null_side",
  "FileFolder.allowedViewerIds": "null_side",
  "Note.folderId": "null_side",
  "Attachment.folderId": "null_side",
  "NoteFolder.parentId": "null_side",
  "FileFolder.parentId": "null_side",
  // account e piattaforma
  UserTotp: "erase",
  TotpRecoveryCode: "erase",
  PasswordResetToken: "erase",
  AccountErasureToken: "erase",
  User: "anonymize",
  UserProfile: "anonymize",
  Invitation: "anonymize",
};

/** Lavoro dell'azienda che resta (mostra Ex membro): le colonne "chi ha fatto" non ereditano mai l'azione della tabella. */
const EXPECTED_KEEP = [
  "Expense",
  "Payment",
  "Expense.createdById",
  "Expense.incurredByUserId",
  "Expense.updatedById",
  "Payment.createdById",
  "Payment.updatedById",
  "MoneyMovement.createdById",
  "Communication.createdById",
  "Note.authorId",
  "NoteFolder.createdById",
  "FileFolder.createdById",
  "Notification.actorId",
  "KanbanWorkspace.createdById",
  "Task.assignedToId",
  "Task.createdById",
  "Client.createdById",
  "Invitation.invitedById",
  "LegalAcceptance",
  "PlatformAdmin",
  "AuditLog",
];

const rule = (k: string) => MEMBER_EXIT_RULES[k];

describe("MEMBER_EXIT_RULES", () => {
  it("le voci non keep coincidono con l'elenco scritto a mano", () => {
    const personal = [
      ...PERSONAL_COLUMNS.Membership.map((c) => `Membership.${c}`),
      ...PERSONAL_COLUMNS.UserProfile.map((c) => `UserProfile.${c}`),
    ];
    const actual = Object.entries(MEMBER_EXIT_RULES)
      .filter(([k, v]) => v.action !== "keep" && !personal.includes(k))
      .map(([k, v]) => [k, v.action]);
    expect(Object.fromEntries(actual)).toEqual(EXPECTED_ACTIONS);
  });

  it("le colonne personali di Membership e UserProfile hanno la loro voce", () => {
    for (const c of PERSONAL_COLUMNS.Membership) expect(rule(`Membership.${c}`)?.action, c).toBe("export_erase");
    for (const c of PERSONAL_COLUMNS.UserProfile) expect(rule(`UserProfile.${c}`)?.action, c).toBe("anonymize");
  });

  it("ogni regola di classe A ha la sua voce di riga", () => {
    for (const r of PRIVACY_RULES.filter((x) => x.class === "A")) expect(rule(r.table), r.table).toBeDefined();
  });

  it("le voci keep decise restano keep", () => {
    for (const k of EXPECTED_KEEP) expect(rule(k)?.action, k).toBe("keep");
  });

  it("ogni voce non keep ha un where; null_side e transfer la colonna; transfer il nuovo valore", () => {
    for (const [k, v] of Object.entries(MEMBER_EXIT_RULES)) {
      expect(ACTIONS, k).toContain(v.action);
      expect(v.why.trim().length, `${k}: why`).toBeGreaterThan(5);
      if (v.action === "keep") continue;
      expect(v.where?.trim(), `${k}: where`).toBeTruthy();
      if (v.action === "null_side" || v.action === "transfer") expect(v.column, `${k}: column`).toBeTruthy();
      if (v.action === "transfer") expect(v.to, `${k}: to`).toBeTruthy();
    }
  });

  it("i where usano solo i parametri $1 e $2", () => {
    for (const [k, v] of Object.entries(MEMBER_EXIT_RULES)) {
      const params = [...(v.where ?? "").matchAll(/\$(\d+)/g)].map((m) => m[1]);
      for (const p of params) expect(["1", "2"], k).toContain(p);
    }
  });

  it("le righe private usano lo stesso predicato di classe A dell'esportazione", () => {
    for (const t of ["Notification", "Activity", "ApiToken", "EmailAccount", "PersonalClient", "PersonalInvoice", "PersonalTaxPayment"]) {
      const visible = PRIVACY_RULES.find((r) => r.table === t)!.visible("$1");
      expect(rule(t)!.where, t).toContain(visible);
    }
  });

  it("i figli seguono il where del padre", () => {
    expect(rule("Note/Attachment")!.where).toContain(rule("Note")!.where!);
    expect(rule("Task/Subtask")!.where).toContain(rule("Task")!.where!);
  });

  it("una riga non ha due azioni: null_side del denaro e' il complemento dell'export_erase", () => {
    const erase = rule("MoneyMovement")!.where!;
    for (const k of ["MoneyMovement.fromAccountId", "MoneyMovement.toAccountId", "MoneyMovement.personalInvoiceId"]) {
      expect(rule(k)!.where, k).toContain(`NOT (${erase})`);
    }
    expect(rule("Task.ownerId")!.where).toContain(`NOT (${rule("Task")!.where!})`);
  });

  it("la nota pubblica non si cancella; le cartelle escono con i discendenti", () => {
    expect(rule("Note")!.where).toContain('NOT "isPublic"');
    for (const t of ["NoteFolder", "FileFolder"]) {
      expect(rule(t)!.where, t).toContain("WITH RECURSIVE");
      expect(rule(t)!.where, t).toContain('c."parentId" = d."id"');
      expect(rule(t)!.where, t).toContain("NOT r.\"isPublic\"");
    }
    expect(rule("Note")!.where).not.toContain("folderId");
    expect(rule("Note.folderId")!.where).toContain(`NOT (${rule("Note")!.where})`);
    expect(rule("KanbanWorkspace")!.where).toContain("isActive");
  });

  it("il transfer del task va solo a un assegnatario membro attivo, altrimenti il task esce", () => {
    expect(rule("Task.ownerId")!.where).toContain("uu.\"isActive\"");
    expect(rule("Task")!.where).toContain('NOT EXISTS (SELECT 1 FROM "Membership"');
  });

  it("ordine di applicazione: rewrite, figli, padri (cartelle, caselle e conti per ultimi), anonymize", () => {
    expect([...MEMBER_EXIT_APPLY_ORDER]).toEqual(["rewrite", "children", "parents", "anonymize"]);
    const ordered = orderedExitRules();
    const phases = ordered.map(([k, r]) => MEMBER_EXIT_APPLY_ORDER.indexOf(exitPhase(k, r)!));
    expect(phases).toEqual([...phases].sort((a, b) => a - b));
    expect(ordered.some(([k]) => k === "Task.ownerId")).toBe(true);
    const keys = ordered.map(([k]) => k);
    const idx = (k: string) => keys.indexOf(k);
    expect(idx("Task.ownerId")).toBeLessThan(idx("Note/Attachment"));
    expect(idx("Note/Attachment")).toBeLessThan(idx("Note"));
    expect(idx("Task")).toBeLessThan(idx("EmailAccount"));
    expect(idx("Communication")).toBeLessThan(idx("EmailAccount"));
    expect(idx("Note")).toBeLessThan(idx("NoteFolder"));
    expect(idx("MoneyMovement")).toBeLessThan(idx("MoneyAccount"));
    expect(idx("EmailAccount")).toBeLessThan(idx("User"));
    expect(keys.every((k) => MEMBER_EXIT_RULES[k]!.action !== "keep")).toBe(true);
  });

  it("la mail della casella condivisa non si cancella e si guardano anche le caselle scollegate", () => {
    const w = rule("Communication")!.where!;
    expect(w).toContain("NOT EXISTS");
    expect(w).toContain('"userId" <> $1');
    // la casella di chi esce non filtra su deletedAt: solo quella dell'altro membro
    const mine = w.slice(0, w.indexOf("NOT EXISTS"));
    expect(mine).not.toContain("deletedAt");
  });

  it("l'incasso di una fattura emessa e la spesa aziendale non escono", () => {
    expect(rule("Payment")!.action).toBe("keep");
    expect(rule("Expense")!.action).toBe("keep");
    expect(rule("MoneyMovement")!.where).toContain('"paymentId" IS NULL');
    expect(rule("MoneyMovement")!.where).toContain('"expenseId" IS NULL');
  });
});
