import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { ConflictError, NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./email-account.repository");
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/lib/auth/encrypt", () => ({
  encrypt: vi.fn((v: string) => `enc:${v}`),
  decrypt: vi.fn((v: string) => v.replace("enc:", "")),
}));
vi.mock("@/modules/communications/communication.repository", () => ({
  listEmailsByAddresses: vi.fn().mockResolvedValue([]),
  listEmails: vi.fn().mockResolvedValue([]),
  countEmails: vi.fn().mockResolvedValue(0),
  findEmailInAddresses: vi.fn(),
  listUnmatchedIdsByCounterpart: vi.fn().mockResolvedValue([]),
  setEntity: vi.fn(async (ids: string[]) => ids.length),
  listUnmatchedEmails: vi.fn().mockResolvedValue([]),
  findByExternalId: vi.fn().mockResolvedValue(null),
  create: vi.fn().mockResolvedValue({ id: "comm1" }),
  createIfNew: vi.fn().mockResolvedValue({ id: "comm1" }),
  findById: vi.fn(),
  update: vi.fn(),
}));

const { imapFetch, imapConnect, simpleParser } = vi.hoisted(() => ({
  imapFetch: vi.fn(),
  imapConnect: vi.fn(),
  simpleParser: vi.fn(),
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    on = vi.fn();
    connect = imapConnect;
    getMailboxLock = vi.fn().mockResolvedValue({ release: vi.fn() });
    fetch = imapFetch;
    logout = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock("mailparser", () => ({ simpleParser }));
const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("nodemailer", () => ({
  createTransport: () => ({ sendMail, close: vi.fn() }),
}));
vi.mock("@/modules/communications/communication.service", () => ({
  createCommunication: vi.fn(),
}));
vi.mock("@/modules/clients/client.service", () => ({
  getClient: vi.fn(async (_actor: unknown, id: string) => ({ id, name: "Dolce Vita" })),
  addContact: vi.fn(),
}));
vi.mock("@/modules/leads/lead.service", () => ({
  getLead: vi.fn(),
  addLeadContact: vi.fn(),
  createLead: vi.fn(),
}));
// Le funzioni pure (candidati, dominio interno) restano vere: solo le query
// verso il DB sono mockate.
vi.mock("./email-match", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./email-match")>()),
  matchEmailToEntity: vi.fn().mockResolvedValue(null),
  matchEmailAddresses: vi.fn().mockResolvedValue(null),
  suggestEntityByDomain: vi.fn().mockResolvedValue(null),
}));

import * as repo from "./email-account.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { matchEmailAddresses, matchEmailToEntity, suggestEntityByDomain } from "./email-match";
import {
  contactNameFrom,
  createEmailAccount,
  createLeadFromEmail,
  deleteEmailAccount,
  emailSnippet,
  forceResync,
  getEmailDetail,
  linkEmail,
  listEmailAccounts,
  listEmailHistory,
  listEmailInbox,
  retryAllUnmatched,
  retryEmailMatch,
  sendEmail,
  syncAllAccounts,
  syncEmailAccount,
  syncMyAccounts,
  syncStatusOf,
  updateEmailAccount,
} from "./email-account.service";
import { currentOrganizationIdOrNull, withOrganization } from "@/lib/organization-context";
import { linkEmailSchema } from "./email-account.schema";
import { createCommunication } from "@/modules/communications/communication.service";
import { addContact } from "@/modules/clients/client.service";
import { createLead } from "@/modules/leads/lead.service";
import type { EmailWithMatch } from "@/modules/communications/communication.repository";
import * as commRepo from "@/modules/communications/communication.repository";
import type { EmailAccountData } from "./email-account.types";

const owner: AuthUser = { id: "u1", role: Role.owner, isActive: true };
const member: AuthUser = {
  id: "u2",
  role: Role.member,
  isActive: true,
  moduleAccess: { email_accounts: "write" },
};
const noAccess: AuthUser = {
  id: "u3",
  role: Role.member,
  isActive: true,
  moduleAccess: { email_accounts: "none" },
};

function record(over: Partial<EmailAccountData> = {}): EmailAccountData {
  return {
    id: "ea1",
    userId: "u2",
    label: "Info",
    emailAddress: "info@test.it",
    imapHost: "imaps.aruba.it",
    imapPort: 993,
    smtpHost: "smtps.aruba.it",
    smtpPort: 465,
    syncEnabled: true,
    lastSyncAt: null,
    createdAt: new Date(),
    ...over,
  };
}

function accountWithPassword(
  over: Partial<EmailAccountData> = {},
): EmailAccountData & { encryptedPassword: string } {
  return { ...record(over), encryptedPassword: "enc:pw" };
}

/** Stream IMAP finto: `onStart` scatta all'inizio dell'iterazione. */
function imapMessages(count: number, onStart?: () => void) {
  return (async function* () {
    onStart?.();
    for (let uid = 1; uid <= count; uid++) {
      yield { uid, source: Buffer.from("raw") };
    }
  })();
}

function parsedEmail(over: Record<string, unknown> = {}) {
  return {
    messageId: "<m1@test.it>",
    from: { value: [{ address: "Mario@Cliente.it" }] },
    to: { value: [{ address: "Info@Test.it" }] },
    subject: "Oggetto",
    text: "ciao",
    date: new Date("2026-09-10T08:00:00Z"),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "qursor.it");
  imapConnect.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("listEmailAccounts", () => {
  it("ritorna gli account dell'utente", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    const result = await listEmailAccounts(member);
    expect(result).toHaveLength(1);
    expect(repo.listForUser).toHaveBeenCalledWith("u2");
  });

  it("permesso negato per utenti senza accesso", async () => {
    await expect(listEmailAccounts(noAccess)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("createEmailAccount", () => {
  it("crea un account con password cifrata e scrive audit", async () => {
    vi.mocked(repo.findByEmail).mockResolvedValue(null);
    vi.mocked(repo.create).mockResolvedValue(record());

    const result = await createEmailAccount(member, {
      label: "Info",
      emailAddress: "info@test.it",
      password: "secret123",
    });

    expect(result.id).toBe("ea1");
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedPassword: "enc:secret123",
        emailAddress: "info@test.it",
      }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_account.create" }),
    );
  });

  it("conflitto se l'email esiste già", async () => {
    vi.mocked(repo.findByEmail).mockResolvedValue({ id: "ea1" });

    await expect(
      createEmailAccount(member, {
        label: "Info",
        emailAddress: "info@test.it",
        password: "secret123",
      }),
    ).rejects.toThrow(ConflictError);
  });

  it("permesso negato per utenti senza accesso", async () => {
    await expect(
      createEmailAccount(noAccess, {
        label: "Info",
        emailAddress: "info@test.it",
        password: "secret123",
      }),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("updateEmailAccount", () => {
  it("aggiorna il label e scrive audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record());
    vi.mocked(repo.update).mockResolvedValue(record({ label: "Nuovo" }));

    const result = await updateEmailAccount(member, "ea1", { label: "Nuovo" });

    expect(result.label).toBe("Nuovo");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_account.update" }),
    );
  });

  it("NotFound se l'account non esiste", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);

    await expect(
      updateEmailAccount(member, "ea1", { label: "Nuovo" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("non modificabile da un altro utente (non owner)", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record({ userId: "u99" }));

    await expect(
      updateEmailAccount(member, "ea1", { label: "Nuovo" }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("owner può modificare account di altri", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record({ userId: "u99" }));
    vi.mocked(repo.update).mockResolvedValue(record({ label: "Nuovo" }));

    const result = await updateEmailAccount(owner, "ea1", { label: "Nuovo" });
    expect(result.label).toBe("Nuovo");
  });

  it("cifra la nuova password se fornita", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record());
    vi.mocked(repo.update).mockResolvedValue(record());

    await updateEmailAccount(member, "ea1", { password: "newpass" });

    expect(repo.update).toHaveBeenCalledWith(
      "ea1",
      expect.objectContaining({ encryptedPassword: "enc:newpass" }),
    );
  });
});

describe("deleteEmailAccount", () => {
  it("soft-deletes e scrive audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record());

    await deleteEmailAccount(member, "ea1");

    expect(repo.softDelete).toHaveBeenCalledWith("ea1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_account.delete" }),
    );
  });

  it("NotFound se non esiste", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(deleteEmailAccount(member, "ea1")).rejects.toThrow(
      NotFoundError,
    );
  });

  it("non cancellabile da un altro utente", async () => {
    vi.mocked(repo.findById).mockResolvedValue(record({ userId: "u99" }));
    await expect(deleteEmailAccount(member, "ea1")).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("listEmailHistory", () => {
  it("recupera email filtrando per indirizzi dell'utente", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([
      record({ emailAddress: "info@test.it" }),
      record({ id: "ea2", emailAddress: "admin@test.it" }),
    ]);

    await listEmailHistory(member);

    expect(commRepo.listEmailsByAddresses).toHaveBeenCalledWith([
      "info@test.it",
      "admin@test.it",
    ]);
  });

  it("ritorna array vuoto se nessun account", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([]);
    const result = await listEmailHistory(member);
    expect(result).toEqual([]);
    expect(commRepo.listEmailsByAddresses).not.toHaveBeenCalled();
  });

  it("permesso negato per utenti senza accesso", async () => {
    await expect(listEmailHistory(noAccess)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("forceResync", () => {
  it("rilegge tutta la casella anche se l'account ha già un lastSyncAt", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword({ lastSyncAt: new Date("2026-01-01T00:00:00Z") }),
    );
    imapFetch.mockReturnValue(imapMessages(0));

    await forceResync(member, "ea1");

    expect(repo.resetLastSync).toHaveBeenCalledWith("ea1");
    expect(imapFetch).toHaveBeenCalledWith("1:*", expect.anything());
  });
});

describe("syncAllAccounts", () => {
  /** Come l'estensione di Prisma: l'elenco e' quello dell'azienda del contesto. */
  function repoPerAzienda(
    perAzienda: Record<string, ReturnType<typeof accountWithPassword>[]>,
    visteDalRepo: (string | null)[],
  ) {
    vi.mocked(repo.listSyncEnabled).mockImplementation(async () => {
      const org = await currentOrganizationIdOrNull();
      visteDalRepo.push(org);
      return perAzienda[org ?? ""] ?? [];
    });
  }

  it("chiamata nell'azienda A elenca e sincronizza solo le caselle di A", async () => {
    const visteDalRepo: (string | null)[] = [];
    repoPerAzienda(
      {
        "org-a": [accountWithPassword({ id: "ea-a", emailAddress: "a@test.it" })],
        "org-b": [accountWithPassword({ id: "ea-b", emailAddress: "b@test.it" })],
      },
      visteDalRepo,
    );
    imapFetch.mockImplementation(() => imapMessages(0));
    const visteDaImap: (string | null)[] = [];
    imapConnect.mockImplementation(async () => {
      visteDaImap.push(await currentOrganizationIdOrNull());
    });

    const results = await withOrganization("org-a", () => syncAllAccounts());

    expect(visteDalRepo).toEqual(["org-a"]);
    expect(results.map((r) => r.accountId)).toEqual(["ea-a"]);
    expect(results.map((r) => r.emailAddress)).toEqual(["a@test.it"]);
    expect(visteDaImap).toEqual(["org-a"]);
  });

  it("l'errore di una casella non ferma le altre", async () => {
    repoPerAzienda(
      {
        "org-a": [
          accountWithPassword({ id: "ea-1" }),
          accountWithPassword({ id: "ea-2" }),
        ],
      },
      [],
    );
    imapFetch.mockImplementation(() => imapMessages(0));
    let chiamate = 0;
    imapConnect.mockImplementation(async () => {
      if (++chiamate === 1) throw new Error("login fallito");
    });

    const results = await withOrganization("org-a", () => syncAllAccounts());

    expect(results.map((r) => r.accountId)).toEqual(["ea-1", "ea-2"]);
    expect(chiamate).toBe(2);
  });
});

describe("performSync", () => {
  it("salva il nome del mittente per mostrarlo nella casella", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(accountWithPassword());
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(
      parsedEmail({ from: { value: [{ address: "mario@cliente.it", name: " Mario Rossi " }] } }),
    );

    await syncEmailAccount(member, "ea1");

    expect(commRepo.createIfNew).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { fromName: "Mario Rossi" } }),
    );
  });

  it("salva gli indirizzi to + cc normalizzati a lowercase", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(
      parsedEmail({ cc: { value: [{ address: "Capo@Test.it" }] } }),
    );

    await syncEmailAccount(member, "ea1");

    expect(commRepo.createIfNew).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAddress: "mario@cliente.it",
        toAddresses: "info@test.it, capo@test.it",
      }),
    );
  });

  it("una mail da un indirizzo interno è considerata inviata", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(
      parsedEmail({ from: { value: [{ address: "collega@qursor.it" }] } }),
    );

    await syncEmailAccount(member, "ea1");

    expect(commRepo.createIfNew).toHaveBeenCalledWith(
      expect.objectContaining({ direction: "outbound" }),
    );
  });

  it("non ricrea una mail già salvata", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(parsedEmail());
    vi.mocked(commRepo.findByExternalId).mockResolvedValueOnce({ id: "c1" });

    const result = await syncEmailAccount(member, "ea1");

    expect(commRepo.createIfNew).not.toHaveBeenCalled();
    expect(result.newEmails).toBe(0);
    expect(result.errors).toEqual([]);
  });

  it("una mail salvata da una sync concorrente non è un errore e lascia avanzare il cursore", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(parsedEmail());
    vi.mocked(commRepo.createIfNew).mockResolvedValueOnce(null);

    const result = await syncEmailAccount(member, "ea1");

    expect(result.newEmails).toBe(0);
    expect(result.errors).toEqual([]);
    expect(repo.updateLastSync).toHaveBeenCalled();
  });

  it("senza Message-ID l'externalId è lo stesso su account diversi", async () => {
    simpleParser.mockResolvedValue(parsedEmail({ messageId: undefined }));

    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    await syncEmailAccount(member, "ea1");

    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword({ id: "ea2", emailAddress: "admin@test.it" }),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    await syncEmailAccount(member, "ea2");

    const [primo, secondo] = vi.mocked(commRepo.createIfNew).mock.calls;
    expect(primo[0].externalId).toMatch(/^no-mid-[0-9a-f]{64}@dedup\.local$/);
    expect(secondo[0].externalId).toBe(primo[0].externalId);
  });

  it("tenta il match su mittente e destinatari esterni, escluso l'account", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(1));
    simpleParser.mockResolvedValue(
      parsedEmail({ cc: { value: [{ address: "Anna@Altro.it" }] } }),
    );

    await syncEmailAccount(member, "ea1");

    expect(matchEmailAddresses).toHaveBeenCalledWith([
      "mario@cliente.it",
      "anna@altro.it",
    ]);
  });

  it("non avanza il cursore se la sync ha errori, anche con email nuove", async () => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(imapMessages(2));
    simpleParser
      .mockResolvedValueOnce(parsedEmail())
      .mockRejectedValueOnce(new Error("parsing fallito"));

    const result = await syncEmailAccount(member, "ea1");

    expect(result.newEmails).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(repo.updateLastSync).not.toHaveBeenCalled();
  });

  it("avanza il cursore all'istante di inizio sync quando non ci sono errori", async () => {
    const start = new Date("2026-09-11T10:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(start);
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(
      accountWithPassword(),
    );
    imapFetch.mockReturnValue(
      imapMessages(0, () => vi.setSystemTime(new Date("2026-09-11T10:05:00Z"))),
    );

    await syncEmailAccount(member, "ea1");

    expect(repo.updateLastSync).toHaveBeenCalledWith("ea1", start);
  });
});

describe("retryEmailMatch", () => {
  it("un member non autore non può rilanciare il match", async () => {
    vi.mocked(commRepo.findById).mockResolvedValue({
      id: "comm1",
      clientId: null,
      leadId: null,
      direction: "inbound",
      fromAddress: "mario@cliente.it",
      toAddresses: "info@test.it",
      createdById: "u99",
    });

    await expect(retryEmailMatch(member, "comm1")).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("retryAllUnmatched", () => {
  it("collega solo le email che ora trovano un match", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    vi.mocked(commRepo.listUnmatchedEmails).mockResolvedValue([
      { id: "c1", fromAddress: "ignoto@altro.it", toAddresses: "info@test.it" },
      { id: "c2", fromAddress: "mario@cliente.it", toAddresses: "info@test.it" },
    ]);
    vi.mocked(matchEmailAddresses)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ clientId: "cli1" });

    const result = await retryAllUnmatched(member);

    expect(result).toEqual({ scanned: 2, matched: 1 });
    expect(commRepo.update).toHaveBeenCalledTimes(1);
    expect(commRepo.update).toHaveBeenCalledWith("c2", { clientId: "cli1" });
  });

  it("permesso negato per utenti senza accesso", async () => {
    await expect(retryAllUnmatched(noAccess)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

/** Email della casella come la restituisce il repository. */
function mailRow(over: Partial<EmailWithMatch> = {}): EmailWithMatch {
  return {
    id: "e1",
    clientId: null,
    leadId: null,
    contactId: null,
    kind: "email",
    direction: "inbound",
    subject: "Pagamento fattura",
    body: "<p>Bonifico disposto</p>",
    occurredAt: new Date("2026-09-23T07:12:00Z"),
    fromAddress: "amministrazione@dolcevita.it",
    toAddresses: "info@test.it",
    durationMinutes: null,
    createdById: "u1",
    createdByName: null,
    createdAt: new Date(),
    clientName: null,
    leadName: null,
    fromName: null,
    ...over,
  };
}

describe("linkEmailSchema", () => {
  it("un cliente o un lead, mai entrambi", () => {
    expect(linkEmailSchema.safeParse({ clientId: "c1", leadId: "l1" }).success).toBe(false);
    expect(linkEmailSchema.safeParse({ leadId: "l1" }).success).toBe(true);
  });
});

describe("syncStatusOf", () => {
  const now = new Date("2026-09-24T10:00:00Z");
  it.each([
    [{ syncEnabled: false, lastSyncAt: new Date("2026-09-24T09:00:00Z") }, "disabled"],
    [{ syncEnabled: true, lastSyncAt: null }, "never"],
    [{ syncEnabled: true, lastSyncAt: new Date("2026-09-23T11:00:00Z") }, "ok"],
    [{ syncEnabled: true, lastSyncAt: new Date("2026-09-23T09:00:00Z") }, "stale"],
  ] as const)("%o → %s", (account, expected) => {
    expect(syncStatusOf(account, now)).toBe(expected);
  });
});

describe("contactNameFrom", () => {
  it.each([
    ["Giulia Ferrari", "g@x.it", { firstName: "Giulia", lastName: "Ferrari" }],
    [null, "amministrazione@x.it", { firstName: "Amministrazione" }],
    [null, "g.ferrari@x.it", { firstName: "G", lastName: "Ferrari" }],
  ] as const)("%s <%s>", (name, address, expected) => {
    expect(contactNameFrom(name, address)).toEqual(expected);
  });
});

describe("emailSnippet", () => {
  it("toglie tag ed entità e tronca con i puntini", () => {
    expect(emailSnippet("<p>Ciao&nbsp;Marco,<br>tutto &amp; subito</p>", 20)).toBe(
      "Ciao Marco, tutto &…",
    );
  });
});

describe("listEmailInbox", () => {
  const accounts = [
    record({ id: "ea1", emailAddress: "info@test.it" }),
    record({ id: "ea2", emailAddress: "marco@test.it" }),
  ];

  it.each([
    [
      "filtri dell'URL",
      { q: " fattura ", dir: "out", match: "todo", account: "ea2", page: "2" },
      { addresses: ["marco@test.it"], search: "fattura", direction: "outbound", onlyUnmatched: true },
      30,
    ],
    [
      "valori non validi ignorati",
      { dir: "boh", account: "di-un-altro", page: "-3" },
      { addresses: ["info@test.it", "marco@test.it"], search: undefined, direction: undefined, onlyUnmatched: false },
      0,
    ],
  ])("%s", async (_label, query, filter, skip) => {
    vi.mocked(repo.listForUser).mockResolvedValue(accounts);

    await listEmailInbox(member, query);

    expect(commRepo.listEmails).toHaveBeenCalledWith(filter, { skip, take: 30 });
  });

  it("propone un collegamento per indirizzo, solo per le email senza match", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue(accounts);
    vi.mocked(commRepo.listEmails).mockResolvedValueOnce([
      mailRow({ id: "e1" }),
      mailRow({ id: "e2" }),
      mailRow({ id: "e3", clientId: "c9", clientName: "Altro" }),
    ]);
    const suggestion = { kind: "client" as const, id: "c1", name: "Dolce Vita" };
    vi.mocked(suggestEntityByDomain).mockResolvedValueOnce(suggestion);

    const inbox = await listEmailInbox(owner, {});

    expect(suggestEntityByDomain).toHaveBeenCalledTimes(1);
    expect(suggestEntityByDomain).toHaveBeenCalledWith("amministrazione@dolcevita.it");
    expect(inbox.suggestions).toEqual({ e1: suggestion, e2: suggestion });
    expect(inbox.items[0]).toMatchObject({
      accountId: "ea1",
      counterpart: "amministrazione@dolcevita.it",
      snippet: "Bonifico disposto",
    });
    expect(inbox.items[0]).not.toHaveProperty("body");
  });

  it("da un collega con il cliente in copia: si risponde al collega, si collega il cliente", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue(accounts);
    vi.mocked(commRepo.listEmails).mockResolvedValueOnce([
      mailRow({ fromAddress: "anna@qursor.it", toAddresses: "info@test.it, mario@cliente.it" }),
    ]);

    const inbox = await listEmailInbox(owner, {});

    expect(inbox.items[0]).toMatchObject({
      counterpart: "anna@qursor.it",
      linkCandidate: "mario@cliente.it",
    });
  });
});

describe("getEmailDetail", () => {
  it("NotFound per un'email che non passa dalla casella dell'utente", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    vi.mocked(commRepo.findEmailInAddresses).mockResolvedValue(null);

    await expect(getEmailDetail(member, "e-altrui")).rejects.toThrow(NotFoundError);
    expect(commRepo.findEmailInAddresses).toHaveBeenCalledWith("e-altrui", ["info@test.it"]);
  });
});

describe("linkEmail", () => {
  beforeEach(() => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    vi.mocked(commRepo.findEmailInAddresses).mockResolvedValue(mailRow());
    vi.mocked(commRepo.listUnmatchedIdsByCounterpart).mockResolvedValue(["e1", "e7"]);
  });

  it("collega anche le altre email della controparte, ricorda l'indirizzo e scrive audit", async () => {
    const result = await linkEmail(owner, "e1", { clientId: "c1" });

    expect(addContact).toHaveBeenCalledWith(owner, {
      clientId: "c1",
      firstName: "Amministrazione",
      email: "amministrazione@dolcevita.it",
    });
    expect(commRepo.setEntity).toHaveBeenCalledWith(["e1", "e7"], {
      clientId: "c1",
      leadId: null,
    });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "communication.linked",
        entityId: "e1",
        before: { clientId: null, leadId: null },
      }),
    );
    expect(result).toEqual({ linked: 2, entityName: "Dolce Vita", contactAdded: true });
  });

  it.each([
    ["l'indirizzo è già di un'altra anagrafica", owner, { clientId: "altro" }],
    ["l'utente non può modificare i clienti", member, null],
  ])("non aggiunge il contatto se %s", async (_label, actor, known) => {
    vi.mocked(matchEmailToEntity).mockResolvedValueOnce(known);

    const result = await linkEmail(actor, "e1", { clientId: "c1" });

    expect(addContact).not.toHaveBeenCalled();
    expect(result.contactAdded).toBe(false);
  });

  it("scollegare tocca solo l'email aperta", async () => {
    vi.mocked(commRepo.findEmailInAddresses).mockResolvedValue(
      mailRow({ clientId: "c1", clientName: "Dolce Vita" }),
    );

    const result = await linkEmail(owner, "e1", {});

    expect(commRepo.listUnmatchedIdsByCounterpart).not.toHaveBeenCalled();
    expect(commRepo.setEntity).toHaveBeenCalledWith(["e1"], { clientId: null, leadId: null });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "communication.unlinked" }),
    );
    expect(result.entityName).toBeNull();
  });
});

describe("createLeadFromEmail", () => {
  it("crea il lead con l'indirizzo della controparte e ci collega le sue email", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    vi.mocked(commRepo.findEmailInAddresses).mockResolvedValue(
      mailRow({ fromAddress: "luca@gmail.com" }),
    );
    vi.mocked(commRepo.listUnmatchedIdsByCounterpart).mockResolvedValue(["e1"]);
    vi.mocked(createLead).mockResolvedValue({
      id: "l1",
      name: "Luca Conti",
      companyName: "Studio Conti",
    } as Awaited<ReturnType<typeof createLead>>);

    const result = await createLeadFromEmail(owner, "e1", {
      companyName: "Studio Conti",
      name: "Luca Conti",
    });

    expect(createLead).toHaveBeenCalledWith(owner, {
      companyName: "Studio Conti",
      name: "Luca Conti",
      email: "luca@gmail.com",
      source: "Email",
    });
    expect(commRepo.setEntity).toHaveBeenCalledWith(["e1"], { clientId: null, leadId: "l1" });
    expect(result).toMatchObject({ leadId: "l1", entityName: "Studio Conti", contactAdded: false });
  });

  it("rifiuta un indirizzo che è già di un cliente o di un lead", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([record()]);
    vi.mocked(commRepo.findEmailInAddresses).mockResolvedValue(mailRow());
    vi.mocked(matchEmailToEntity).mockResolvedValueOnce({ clientId: "c1" });

    await expect(createLeadFromEmail(owner, "e1", { companyName: "Doppione" })).rejects.toThrow(
      ConflictError,
    );
    expect(createLead).not.toHaveBeenCalled();
  });

  it("serve il permesso di creare lead", async () => {
    const soloEmail: AuthUser = { ...member, moduleAccess: { email_accounts: "write", leads: "read" } };

    await expect(createLeadFromEmail(soloEmail, "e1", { companyName: "X" })).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("sendEmail", () => {
  beforeEach(() => {
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(accountWithPassword());
    sendMail.mockResolvedValue({ messageId: "<out1@test.it>" });
  });

  const input = {
    emailAccountId: "ea1",
    to: "Mario@Cliente.it",
    subject: "Preventivo",
    body: "<p>Ecco</p>",
  };

  it("senza cliente indicato registra l'email sul destinatario riconosciuto", async () => {
    vi.mocked(matchEmailAddresses).mockResolvedValueOnce({ clientId: "cli1" });

    await sendEmail(member, input);

    expect(matchEmailAddresses).toHaveBeenCalledWith(["mario@cliente.it"]);
    expect(createCommunication).toHaveBeenCalledWith(
      member,
      expect.objectContaining({ clientId: "cli1", direction: "outbound" }),
    );
  });

  it("senza match resta nella casella, da collegare", async () => {
    await sendEmail(member, input);

    expect(createCommunication).not.toHaveBeenCalled();
    expect(commRepo.createIfNew).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: "outbound",
        toAddresses: "mario@cliente.it",
        externalId: "<out1@test.it>",
        createdById: "u2",
      }),
    );
  });
});

describe("syncMyAccounts", () => {
  it("sincronizza solo gli account con la sync attiva", async () => {
    vi.mocked(repo.listForUser).mockResolvedValue([
      record({ id: "ea1" }),
      record({ id: "ea2", syncEnabled: false }),
    ]);
    vi.mocked(repo.findByIdWithPassword).mockResolvedValue(accountWithPassword());
    imapFetch.mockReturnValue(imapMessages(0));

    const result = await syncMyAccounts(member);

    expect(repo.findByIdWithPassword).toHaveBeenCalledTimes(1);
    expect(repo.findByIdWithPassword).toHaveBeenCalledWith("ea1");
    expect(result).toEqual({ accounts: 1, newEmails: 0, errors: [] });
  });
});
