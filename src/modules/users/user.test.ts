import { describe, it, expect, vi, beforeEach } from "vitest";
import { DashboardView, Role } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  SupportReadOnlyError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { SERVICE_ACCOUNT_EMAIL, SERVICE_ACCOUNT_NAME, serviceAccountEmailFor } from "@/lib/service-account";
import { currentOrganizationId, isReadOnlyContext } from "@/lib/organization-context";

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "default-organization"),
  isReadOnlyContext: vi.fn(async () => false),
}));
vi.mock("./user.repository");
vi.mock("./user.platform");
vi.mock("@/modules/mailer/security-notice", () => ({ sendSecurityNotice: vi.fn(async () => undefined) }));
const activeOwnersExcept = vi.hoisted(() => vi.fn<(userId: string) => Promise<number>>(async () => 1));
vi.mock("@/modules/invitations/invitation.repository", () => ({ isOpenSignupTrial: vi.fn(async () => false) }));
vi.mock("@/lib/platform/email-registered", () => ({ isEmailRegistered: vi.fn(async () => false) }));
vi.mock("@/modules/subscriptions/subscription.users", () => ({ assertUserSeatAvailable: vi.fn(async () => undefined) }));
// changeRole e setActive girano in una transaction() col lock degli owner: qui il lock e la transazione sono finti, la regola vera si prova nei test di integrazione di member-exit.
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
}));
vi.mock("@/modules/member-exit/member-exit.service", () => ({
  lockOrganizationOwners: vi.fn(async () => undefined),
  assertAtLeastOneActiveOwner: vi.fn(async (_tx: unknown, _org: string, userId: string) => {
    const { ConflictError: Conflict } = await import("@/lib/errors");
    if ((await activeOwnersExcept(userId)) === 0) throw new Conflict("L'azienda deve avere almeno un owner attivo");
  }),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

const provider = {
  put: vi.fn<(key: string, data: Buffer, contentType: string) => Promise<void>>(
    async () => {},
  ),
  get: vi.fn(async () => Buffer.from("")),
  delete: vi.fn<(key: string) => Promise<void>>(async () => {}),
  getUrl: vi.fn(() => null),
};
// Mock PARZIALE: la chiave della firma è pura e resta vera.
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: vi.fn(() => provider),
}));

import { isOpenSignupTrial } from "@/modules/invitations/invitation.repository";
import * as userRepo from "./user.repository";
import * as userPlatform from "./user.platform";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { assertUserSeatAvailable } from "@/modules/subscriptions/subscription.users";
import { writeAuditLog } from "@/modules/audit/audit.service";
import {
  changeRole,
  createServiceAccount,
  getModuleAccess,
  getProfile,
  createUserWithPassword,
  listModuleAccessForUsers,
  listModuleKeys,
  listUserOptions,
  listUsers,
  login,
  removeSignature,
  setActive,
  setSignature,
  updateModuleAccess,
  updateProfile,
  updateUser,
} from "./user.service";
import { updateProfileSchema } from "./user.schema";
import type { UserListItem, UserProfileData } from "./user.types";

function profileData(over: Partial<UserProfileData> = {}): UserProfileData {
  return {
    userId: "m1",
    firstName: null,
    lastName: null,
    displayName: null,
    vatNumber: null,
    taxCode: null,
    taxRegime: "ordinario",
    contributoPrevidenzialeRate: 0,
    invoicePrefix: null,
    invoiceCurrentYear: null,
    invoiceNextSequence: 1,
    defaultMoneyAccountId: null,
    email: null,
    phone: null,
    website: null,
    pec: null,
    sdi: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    postalCode: null,
    province: null,
    country: "IT",
    iban: null,
    bankName: null,
    logoUrl: null,
    signatureUrl: null,
    signatureStorageKey: null,
    signatureMimeType: null,
    discordUserId: null,
    googleCalendarEmail: null,
    preferredTheme: null,
    defaultDashboard: DashboardView.data,
    ...over,
  };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function listItem(over: Partial<UserListItem> = {}): UserListItem {
  return {
    id: "t1",
    name: "Tizio",
    email: "tizio@example.it",
    role: Role.member,
    isActive: true,
    createdAt: new Date("2026-01-01"),
    discordUserId: null,
    googleCalendarEmail: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(userPlatform.noteEmailProbe).mockResolvedValue({ detail: true });
  vi.mocked(isOpenSignupTrial).mockResolvedValue(false);
});

describe("login", () => {
  it("ritorna l'utente con credenziali valide", async () => {
    const passwordHash = await hashPassword("S3gr3t0!x");
    vi.mocked(userRepo.findByEmailWithSecret).mockResolvedValue({
      organizationId: "default-organization",
      id: "u1",
      name: "Mario",
      email: "mario@example.it",
      role: Role.owner,
      isActive: true,
      deletedAt: null,
      passwordHash,
    });

    const user = await login({ email: "mario@example.it", password: "S3gr3t0!x" });
    expect(user).toMatchObject({ id: "u1", role: Role.owner });
  });

  it("rifiuta password errata", async () => {
    const passwordHash = await hashPassword("S3gr3t0!x");
    vi.mocked(userRepo.findByEmailWithSecret).mockResolvedValue({
      organizationId: "default-organization",
      id: "u1",
      name: "Mario",
      email: "mario@example.it",
      role: Role.owner,
      isActive: true,
      deletedAt: null,
      passwordHash,
    });
    await expect(
      login({ email: "mario@example.it", password: "sbagliata" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rifiuta utente disattivato", async () => {
    const passwordHash = await hashPassword("S3gr3t0!x");
    vi.mocked(userRepo.findByEmailWithSecret).mockResolvedValue({
      organizationId: "default-organization",
      id: "u1",
      name: "Mario",
      email: "mario@example.it",
      role: Role.owner,
      isActive: false,
      deletedAt: null,
      passwordHash,
    });
    await expect(
      login({ email: "mario@example.it", password: "S3gr3t0!x" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rifiuta email inesistente", async () => {
    vi.mocked(userRepo.findByEmailWithSecret).mockResolvedValue(null);
    await expect(
      login({ email: "nessuno@example.it", password: "qualcosa" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("createUserWithPassword", () => {
  const input = { name: "X", email: "x@example.it", password: "password123" };

  beforeEach(() => {
    vi.mocked(isEmailRegistered).mockResolvedValue(false);
    vi.mocked(assertUserSeatAvailable).mockResolvedValue(undefined);
  });

  it("member non può crearla", async () => {
    await expect(createUserWithPassword(member, input)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("un admin non può crearla, nemmeno per un member (solo l'owner)", async () => {
    await expect(createUserWithPassword(admin, { ...input, role: Role.member })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(createUserWithPassword(admin, { ...input, role: Role.owner })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("azienda in prova da registrazione: rifiuta prima della ricerca dell'email e non crea", async () => {
    vi.mocked(isOpenSignupTrial).mockResolvedValue(true);
    await expect(createUserWithPassword(owner, input)).rejects.toThrow(
      "Nelle aziende in prova i colleghi si aggiungono con un invito",
    );
    expect(isOpenSignupTrial).toHaveBeenCalledWith("default-organization");
    expect(isEmailRegistered).not.toHaveBeenCalled();
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("rifiuta email già registrata", async () => {
    vi.mocked(isEmailRegistered).mockResolvedValue(true);
    await expect(createUserWithPassword(owner, input)).rejects.toBeInstanceOf(ConflictError);
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("email già registrata: conta il sondaggio per l'azienda e risponde chiaro", async () => {
    vi.mocked(isEmailRegistered).mockResolvedValue(true);
    await expect(createUserWithPassword(owner, input)).rejects.toThrow("Email già registrata");
    expect(userPlatform.noteEmailProbe).toHaveBeenCalledWith("default-organization", "o1");
  });

  it("email già registrata oltre il tetto: risposta vaga, senza dire perché", async () => {
    vi.mocked(isEmailRegistered).mockResolvedValue(true);
    vi.mocked(userPlatform.noteEmailProbe).mockResolvedValue({ detail: false });
    const error = await createUserWithPassword(owner, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toBe("Non è possibile usare questo indirizzo");
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("in sessione di supporto (sola lettura) rifiuta e non scrive niente", async () => {
    vi.mocked(isReadOnlyContext).mockResolvedValueOnce(true);
    await expect(createUserWithPassword(owner, input)).rejects.toBeInstanceOf(SupportReadOnlyError);
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
    expect(userPlatform.noteEmailProbe).not.toHaveBeenCalled();
  });

  it("email libera: nessun sondaggio contato", async () => {
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "new" });
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "new" }));
    await createUserWithPassword(owner, input);
    expect(userPlatform.noteEmailProbe).not.toHaveBeenCalled();
  });

  it("l'unicità non distingue le maiuscole: controlla l'email normalizzata", async () => {
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "new" });
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "new", email: "mario@rossi.it" }));
    await createUserWithPassword(owner, { ...input, email: "  Mario@Rossi.IT " });
    expect(isEmailRegistered).toHaveBeenCalledWith("mario@rossi.it");
    expect(userPlatform.createMemberUser).toHaveBeenCalledWith(expect.objectContaining({ email: "mario@rossi.it" }));
  });

  it("posti pieni: rifiuta e non crea", async () => {
    vi.mocked(assertUserSeatAvailable).mockRejectedValue(new ConflictError("Limite utenti raggiunto"));
    await expect(createUserWithPassword(owner, input)).rejects.toBeInstanceOf(ConflictError);
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("owner crea utente con profilo e lascia l'audit user.created_direct", async () => {
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "new" });
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "new", email: "x@example.it" }));
    const created = await createUserWithPassword(owner, input);
    expect(created.id).toBe("new");
    expect(userPlatform.createMemberUser).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "default-organization", role: Role.member, passwordHash: expect.any(String) }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "o1", action: "user.created_direct", entityType: "User", entityId: "new" }),
    );
  });

  it("l'owner può crearla con un ruolo diverso da member", async () => {
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "new2" });
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "new2", role: Role.admin }));
    const created = await createUserWithPassword(owner, { ...input, role: Role.admin });
    expect(created.id).toBe("new2");
  });
});

describe("listUsers", () => {
  it("member non può listare", async () => {
    await expect(listUsers(member)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("admin può listare", async () => {
    vi.mocked(userRepo.listUsers).mockResolvedValue([listItem()]);
    const users = await listUsers(admin);
    expect(users).toHaveLength(1);
  });
});

describe("changeRole", () => {
  it("solo owner: admin viene rifiutato", async () => {
    await expect(
      changeRole(admin, { userId: "t1", role: Role.owner }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("utente inesistente → NotFound", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(
      changeRole(owner, { userId: "x", role: Role.admin }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cambia ruolo e scrive audit log", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ role: Role.member }));
    vi.mocked(userRepo.updateRole).mockResolvedValue(listItem({ role: Role.admin }));

    const updated = await changeRole(owner, { userId: "t1", role: Role.admin });
    expect(updated.role).toBe(Role.admin);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.role_changed",
        entityType: "User",
        entityId: "t1",
        // Il nome rende la entry leggibile: "Ruolo utente cambiato · Tizio".
        before: { name: "Tizio", role: Role.member },
        after: { name: "Tizio", role: Role.admin },
      }),
    );
  });

  it("ruolo invariato: nessun audit", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ role: Role.admin }));
    await changeRole(owner, { userId: "t1", role: Role.admin });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

describe("updateUser", () => {
  const baseInput = {
    userId: "t1",
    name: "Nuovo Nome",
    email: "nuovo@example.it",
    role: Role.admin,
    isActive: true,
    newPassword: "",
  };

  it("member non può modificare utenti", async () => {
    await expect(updateUser(member, baseInput)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("utente inesistente → NotFound", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(updateUser(owner, baseInput)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("azienda in prova da registrazione: il cambio di email e' rifiutato, il resto si salva", async () => {
    vi.mocked(isOpenSignupTrial).mockResolvedValue(true);
    vi.mocked(userRepo.findById).mockResolvedValue(listItem());
    await expect(updateUser(owner, baseInput)).rejects.toThrow(
      "Nelle aziende in prova l'email di un utente non si cambia da qui",
    );
    expect(userRepo.updateUser).not.toHaveBeenCalled();
    expect(userPlatform.findAccountIdByEmail).not.toHaveBeenCalled();
    // Stessa email: nessun rifiuto.
    vi.mocked(userRepo.updateUser).mockResolvedValue(listItem());
    await expect(updateUser(owner, { ...baseInput, email: listItem().email })).resolves.toBeDefined();
  });

  it("email già usata da un altro → ConflictError", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem());
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue("altro");
    await expect(updateUser(owner, baseInput)).rejects.toBeInstanceOf(ConflictError);
  });

  it("email usata da un altro: conta il sondaggio e, oltre il tetto, risponde vago", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem());
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue("altro");
    await expect(updateUser(owner, baseInput)).rejects.toThrow("Email già registrata");
    expect(userPlatform.noteEmailProbe).toHaveBeenCalledWith("default-organization", "o1");
    vi.mocked(userPlatform.noteEmailProbe).mockResolvedValue({ detail: false });
    await expect(updateUser(owner, baseInput)).rejects.toThrow("Non è possibile usare questo indirizzo");
  });

  it("aggiorna i campi e scrive audit log se ruolo cambia", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(
      listItem({ role: Role.member }),
    );
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue(null);
    vi.mocked(userRepo.updateUser).mockResolvedValue(
      listItem({ name: "Nuovo Nome", email: "nuovo@example.it", role: Role.admin }),
    );

    const updated = await updateUser(owner, baseInput);
    expect(updated.name).toBe("Nuovo Nome");
    expect(userRepo.updateUser).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ name: "Nuovo Nome", role: Role.admin }),
      expect.anything(),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.role_changed",
        // `after.name` è il nome nuovo: se il ruolo cambia insieme al nome,
        // il dettaglio mostra entrambe le modifiche.
        before: { name: "Tizio", role: Role.member },
        after: { name: "Nuovo Nome", role: Role.admin },
      }),
    );
  });

  it("senza cambio ruolo nessun audit", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(
      listItem({ role: Role.admin }),
    );
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue(null);
    vi.mocked(userRepo.updateUser).mockResolvedValue(listItem({ role: Role.admin }));

    await updateUser(owner, { ...baseInput, role: Role.admin });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("password vuota non aggiorna il passwordHash", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem());
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue(null);
    vi.mocked(userRepo.updateUser).mockResolvedValue(listItem());

    await updateUser(owner, { ...baseInput, role: Role.member, newPassword: "" });
    expect(userRepo.updateUser).toHaveBeenCalledWith(
      "t1",
      expect.not.objectContaining({ passwordHash: expect.any(String) }),
      expect.anything(),
    );
  });

  it("admin ha livello 'write' di default: può modificare un member (senza cambiare ruolo)", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ role: Role.member }));
    vi.mocked(userPlatform.findAccountIdByEmail).mockResolvedValue(null);
    vi.mocked(userRepo.updateUser).mockResolvedValue(
      listItem({ name: "Nuovo Nome", role: Role.member }),
    );
    const updated = await updateUser(admin, { ...baseInput, role: Role.member });
    expect(updated.name).toBe("Nuovo Nome");
  });

  it("un admin NON può cambiare ruolo tramite updateUser (solo changeRole, owner-only)", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ role: Role.member }));
    await expect(updateUser(admin, { ...baseInput, role: Role.admin })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("un admin NON può modificare l'account di un owner", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "t1", role: Role.owner }));
    await expect(
      updateUser(admin, { ...baseInput, role: Role.owner }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("setActive", () => {
  it("un admin può disattivare un member", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ role: Role.member }));
    vi.mocked(userRepo.setActive).mockResolvedValue(listItem({ isActive: false }));
    const updated = await setActive(admin, { userId: "t1", isActive: false });
    expect(updated.isActive).toBe(false);
  });

  it("un admin NON può disattivare l'account di un owner", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "t1", role: Role.owner }));
    await expect(
      setActive(admin, { userId: "t1", isActive: false }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("un member non può disattivare nessuno", async () => {
    await expect(
      setActive(member, { userId: "t1", isActive: false }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("updateModuleAccess", () => {
  const grants = [{ module: "money" as const, level: "write" as const }];

  it("un admin non può modificare i permessi per modulo (solo owner)", async () => {
    await expect(
      updateModuleAccess(admin, { userId: "t1", grants }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("utente inesistente → NotFound", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(
      updateModuleAccess(owner, { userId: "x", grants }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("non si possono assegnare permessi a un owner (bypassa sempre, non ne ha bisogno)", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "t1", role: Role.owner }));
    await expect(
      updateModuleAccess(owner, { userId: "t1", grants }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("il livello 'manage' sul modulo users è sempre bloccato", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "t1", role: Role.member }));
    await expect(
      updateModuleAccess(owner, {
        userId: "t1",
        grants: [{ module: "users", level: "manage" }],
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner aggiorna i permessi e scrive audit log con before/after", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "t1", role: Role.member }));
    vi.mocked(userRepo.getModuleAccess)
      .mockResolvedValueOnce([{ module: "money", level: "none" }]) // before
      .mockResolvedValueOnce([{ module: "money", level: "write" }]); // after (valore finale)

    const result = await updateModuleAccess(owner, { userId: "t1", grants });

    expect(userRepo.setModuleAccess).toHaveBeenCalledWith("t1", grants, owner.id);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.module_access_changed",
        entityType: "User",
        entityId: "t1",
        before: { name: "Tizio", grants: [{ module: "money", level: "none" }] },
        after: { name: "Tizio", grants },
      }),
    );
    expect(result).toEqual([{ module: "money", level: "write" }]);
  });
});

describe("createServiceAccount", () => {
  it("un admin non può crearlo (solo owner)", async () => {
    await expect(createServiceAccount(admin)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
  });

  it("in sessione di supporto (sola lettura) non crea né riallinea niente", async () => {
    vi.mocked(isReadOnlyContext).mockResolvedValueOnce(true);
    await expect(createServiceAccount(owner)).rejects.toBeInstanceOf(SupportReadOnlyError);
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
    expect(userRepo.setModuleAccess).not.toHaveBeenCalled();
  });

  it("rifiuta se l'email è già di un utente che non è un account macchina", async () => {
    vi.mocked(userPlatform.findServiceAccountCandidate).mockResolvedValue({
      id: "u1",
      isServiceAccount: false,
    });
    await expect(createServiceAccount(owner)).rejects.toBeInstanceOf(ConflictError);
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
    expect(userRepo.setModuleAccess).not.toHaveBeenCalled();
  });

  it("non esiste ancora: lo crea, allinea i permessi e scrive audit log", async () => {
    vi.mocked(userPlatform.findServiceAccountCandidate).mockResolvedValue(null);
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "svc1" });
    vi.mocked(userRepo.findById).mockResolvedValue(
      listItem({ id: "svc1", name: SERVICE_ACCOUNT_NAME, email: SERVICE_ACCOUNT_EMAIL }),
    );

    const account = await createServiceAccount(owner);

    expect(account.id).toBe("svc1");
    expect(userPlatform.createMemberUser).toHaveBeenCalledWith({
      organizationId: "default-organization",
      name: SERVICE_ACCOUNT_NAME,
      email: SERVICE_ACCOUNT_EMAIL,
      passwordHash: null,
      role: Role.member,
      isServiceAccount: true,
      invoiceCurrentYear: new Date().getFullYear(),
    });
    expect(userRepo.setModuleAccess).toHaveBeenCalledWith(
      "svc1",
      expect.arrayContaining([
        { module: "tasks", level: "manage" },
        { module: "mcp", level: "manage" },
        { module: "quotes", level: "manage" },
        { module: "money", level: "manage" },
      ]),
      owner.id,
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.service_account_created",
        entityType: "User",
        entityId: "svc1",
      }),
    );
  });

  it("esiste già come account macchina: riallinea i permessi senza ricrearlo né riscrivere l'audit", async () => {
    vi.mocked(userPlatform.findServiceAccountCandidate).mockResolvedValue({
      id: "svc1",
      isServiceAccount: true,
    });
    vi.mocked(userRepo.findById).mockResolvedValue(
      listItem({ id: "svc1", name: SERVICE_ACCOUNT_NAME, email: SERVICE_ACCOUNT_EMAIL }),
    );

    const account = await createServiceAccount(owner);

    expect(account.id).toBe("svc1");
    expect(userPlatform.createMemberUser).not.toHaveBeenCalled();
    expect(userRepo.ensureMembership).toHaveBeenCalledWith("svc1");
    expect(userRepo.setModuleAccess).toHaveBeenCalledOnce();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("in un'altra azienda cerca e crea l'account con l'email di quell'azienda", async () => {
    vi.mocked(currentOrganizationId).mockResolvedValueOnce("org-b");
    vi.mocked(userPlatform.findServiceAccountCandidate).mockResolvedValue(null);
    vi.mocked(userPlatform.createMemberUser).mockResolvedValue({ id: "svcB" });
    vi.mocked(userRepo.findById).mockResolvedValue(listItem({ id: "svcB" }));

    await createServiceAccount(owner);

    const email = serviceAccountEmailFor("org-b");
    expect(email).not.toBe(SERVICE_ACCOUNT_EMAIL);
    expect(userPlatform.findServiceAccountCandidate).toHaveBeenCalledWith(email);
    expect(userPlatform.createMemberUser).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-b", name: SERVICE_ACCOUNT_NAME, email }),
    );
  });
});

// --- listUserOptions ---
describe("listUserOptions", () => {
  it("inactive user cannot list user options", async () => {
    const inactive: AuthUser = { id: "x", role: Role.member, isActive: false };
    await expect(listUserOptions(inactive)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("any active user can list user options", async () => {
    vi.mocked(userRepo.listUserNames).mockResolvedValue([
      { id: "u1", name: "Mario", googleCalendarEmail: null },
    ]);
    const result = await listUserOptions(member);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Mario");
  });
});

// --- getProfile ---
describe("getProfile", () => {
  it("user can view own profile", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profileData());
    const result = await getProfile(member, member.id);
    expect(result).toBeDefined();
    expect(userRepo.getProfile).toHaveBeenCalledWith(member.id);
  });

  it("member cannot view another user's profile", async () => {
    await expect(getProfile(member, "other")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("admin can view another user's profile", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profileData({ userId: "t1" }));
    const result = await getProfile(admin, "t1");
    expect(result?.userId).toBe("t1");
  });
});

// --- getModuleAccess ---
describe("getModuleAccess", () => {
  it("only owner can view module access", async () => {
    await expect(getModuleAccess(admin, "t1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("owner retrieves module access map", async () => {
    vi.mocked(userRepo.getModuleAccess).mockResolvedValue([
      { module: "money", level: "write" },
    ]);
    const result = await getModuleAccess(owner, "t1");
    expect(result).toEqual([{ module: "money", level: "write" }]);
  });
});

// --- listModuleAccessForUsers ---
describe("listModuleAccessForUsers", () => {
  it("non-owner gets empty result (no error)", async () => {
    const result = await listModuleAccessForUsers(admin, ["u1", "u2"]);
    expect(result).toEqual({});
  });

  it("owner gets access map for multiple users", async () => {
    vi.mocked(userRepo.getModuleAccessForUsers).mockResolvedValue({
      u1: [{ module: "money", level: "write" }],
      u2: [{ module: "money", level: "none" }],
    });
    const result = await listModuleAccessForUsers(owner, ["u1", "u2"]);
    expect(Object.keys(result)).toHaveLength(2);
  });
});

// --- listModuleKeys ---
describe("listModuleKeys", () => {
  it("returns the MODULE_KEYS array", () => {
    const keys = listModuleKeys();
    expect(Array.isArray(keys)).toBe(true);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toContain("money");
    expect(keys).toContain("users");
  });
});

// Nota: il caso "tema valido" è già coperto end-to-end da
// "l'utente salva il proprio tema" più sotto — qui restano solo i
// comportamenti non ovvi (semantica di «» divergente per campo: azzera vs
// non-tocca) e i formati rifiutati.
describe("updateProfileSchema — semantica di «» (stringa vuota) per campo", () => {
  it.each([
    ["preferredTheme: «» azzera la preferenza (null)", { preferredTheme: "" }, "preferredTheme", null],
    ["discordUserId: valorizzato con uno snowflake numerico valido", { discordUserId: "123456789012345678" }, "discordUserId", "123456789012345678"],
    ["discordUserId: «» lascia il campo intoccato (undefined, non azzerato)", { discordUserId: "" }, "discordUserId", undefined],
    ["googleCalendarEmail: valorizzato con un'email valida", { googleCalendarEmail: "mario.rossi@gmail.com" }, "googleCalendarEmail", "mario.rossi@gmail.com"],
    ["googleCalendarEmail: «» lascia il campo intoccato (undefined, non azzerato)", { googleCalendarEmail: "" }, "googleCalendarEmail", undefined],
  ] as const)("%s", (_descrizione, input, campo, esito) => {
    const parsed = updateProfileSchema.parse(input);
    expect(parsed[campo]).toBe(esito);
  });
});

describe("updateProfileSchema — formati rifiutati", () => {
  it("tema, discordUserId (handle o con @) e googleCalendarEmail non validi vengono rifiutati", () => {
    expect(() => updateProfileSchema.parse({ preferredTheme: "solarized" })).toThrow();
    // Deve essere l'ID numerico Discord, non lo username/handle.
    expect(() => updateProfileSchema.parse({ discordUserId: ".fyruz" })).toThrow();
    // Guardia anti-regressione sull'ancoraggio della regex (^...$): senza,
    // la sottostringa numerica farebbe match comunque.
    expect(() => updateProfileSchema.parse({ discordUserId: "@123456789012345678" })).toThrow();
    expect(() => updateProfileSchema.parse({ googleCalendarEmail: "non-una-email" })).toThrow();
  });
});

describe("updateProfile — tema", () => {
  it("l'utente salva il proprio tema", async () => {
    vi.mocked(userRepo.upsertProfile).mockResolvedValue(
      profileData({ preferredTheme: "dark" }),
    );
    const updated = await updateProfile(member, member.id, {
      preferredTheme: "dark",
    });
    expect(updated.preferredTheme).toBe("dark");
    expect(userRepo.upsertProfile).toHaveBeenCalledWith(
      member.id,
      expect.objectContaining({ preferredTheme: "dark" }),
    );
  });

  it("un member non può modificare il profilo altrui", async () => {
    await expect(
      updateProfile(member, "altro", { preferredTheme: "dark" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("setSignature", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const upload = (over: Partial<{ mimeType: string; size: number; data: Buffer }> = {}) => ({
    mimeType: "image/png",
    size: PNG.length,
    data: PNG,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(userRepo.getProfile).mockResolvedValue(
      profileData({ signatureStorageKey: "users/m1/signature-old.png" }),
    );
    vi.mocked(userRepo.setSignature).mockImplementation(
      async (_id, data) => profileData(data),
    );
  });

  it.each([
    ["SVG", upload({ mimeType: "image/svg+xml" })],
    ["oltre il tetto", upload({ size: 2 * 1024 * 1024 })],
    ["byte che non sono un PNG", upload({ data: Buffer.from("<html>") })],
  ])("rifiuta %s senza scrivere nulla", async (_caso, file) => {
    await expect(setSignature(member, member.id, file)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(provider.put).not.toHaveBeenCalled();
    expect(userRepo.setSignature).not.toHaveBeenCalled();
  });

  it("scrive il file nuovo, aggiorna il profilo, registra, e solo alla fine cancella il vecchio", async () => {
    const after = await setSignature(member, member.id, upload());

    const key = provider.put.mock.calls[0][0];
    expect(key).toMatch(/^org\/[A-Za-z0-9_-]+\/users\/m1\/signature-[0-9a-f-]+\.png$/);
    expect(after.signatureUrl).toMatch(/^\/api\/v1\/users\/m1\/signature\?v=/);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.signature_updated", entityId: "m1" }),
    );
    expect(provider.delete).toHaveBeenCalledWith("users/m1/signature-old.png");
    const order = [
      provider.put.mock.invocationCallOrder[0],
      vi.mocked(userRepo.setSignature).mock.invocationCallOrder[0],
      vi.mocked(writeAuditLog).mock.invocationCallOrder[0],
      provider.delete.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("un member non carica la firma di un altro utente", async () => {
    await expect(setSignature(member, "altro", upload())).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(provider.put).not.toHaveBeenCalled();
  });
});

describe("ultimo owner", () => {
  const ultimoOwner = () => listItem({ id: "o1", role: Role.owner });

  it("changeRole: l'ultimo owner non si retrocede", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(ultimoOwner());
    activeOwnersExcept.mockResolvedValue(0);
    await expect(changeRole(owner, { userId: "o1", role: "admin" })).rejects.toBeInstanceOf(ConflictError);
    expect(userRepo.updateRole).not.toHaveBeenCalled();
  });

  it("changeRole: con un altro owner attivo si può", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(ultimoOwner());
    activeOwnersExcept.mockResolvedValue(1);
    vi.mocked(userRepo.updateRole).mockResolvedValue(listItem({ id: "o1", role: Role.admin }));
    await expect(changeRole(owner, { userId: "o1", role: "admin" })).resolves.toMatchObject({ role: Role.admin });
  });

  it("setActive: l'ultimo owner non si disattiva da solo", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(ultimoOwner());
    activeOwnersExcept.mockResolvedValue(0);
    await expect(setActive(owner, { userId: "o1", isActive: false })).rejects.toBeInstanceOf(ConflictError);
    expect(userRepo.setActive).not.toHaveBeenCalled();
  });

  it("updateUser: l'ultimo owner non si retrocede né si disattiva da qui", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(ultimoOwner());
    activeOwnersExcept.mockResolvedValue(0);
    const base = { userId: "o1", name: "Tizio", email: "tizio@example.it" };
    await expect(updateUser(owner, { ...base, role: "admin", isActive: true })).rejects.toBeInstanceOf(ConflictError);
    await expect(updateUser(owner, { ...base, role: "owner", isActive: false })).rejects.toBeInstanceOf(ConflictError);
    expect(userRepo.updateUser).not.toHaveBeenCalled();
  });
});

describe("profilo di una persona fuori azienda", () => {
  it("updateProfile, setSignature e removeSignature: NotFound se il bersaglio non è membro", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    await expect(updateProfile(admin, "altrove", { firstName: "X" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setSignature(admin, "altrove", { mimeType: "image/png", size: png.length, data: png }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(removeSignature(admin, "altrove")).rejects.toBeInstanceOf(NotFoundError);
    expect(userRepo.upsertProfile).not.toHaveBeenCalled();
    expect(userRepo.setSignature).not.toHaveBeenCalled();
  });

  it("il proprio profilo non chiede la verifica", async () => {
    vi.mocked(userRepo.upsertProfile).mockResolvedValue(profileData({ userId: admin.id }));
    await updateProfile(admin, admin.id, { firstName: "Io" });
    expect(userRepo.findById).not.toHaveBeenCalled();
  });
});

