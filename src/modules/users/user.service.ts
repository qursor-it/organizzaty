import { cache } from "react";
import { transaction } from "@/lib/db";
import { assertAtLeastOneActiveOwner, lockOrganizationOwners } from "@/modules/member-exit/member-exit.service";
import { Role } from "@/generated/prisma/client";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  SupportReadOnlyError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { NAME_MAX, plainName } from "@/lib/plain-name";
import { currentOrganizationId, isReadOnlyContext } from "@/lib/organization-context";
import { formatBytes } from "@/lib/format-size";
import { matchesImageSignature } from "@/lib/image-signature";
import {
  hasModuleAccess,
  MODULE_KEYS,
  requirePermission,
  type AuthUser,
} from "@/lib/permissions";
import { SERVICE_ACCOUNT_GRANTS, SERVICE_ACCOUNT_NAME, serviceAccountEmailFor } from "@/lib/service-account";
import { createStorageProvider, userSignatureKey } from "@/lib/storage";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { findLoginIdentityById } from "@/lib/platform/login-identity";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { isOpenSignupTrial } from "@/modules/invitations/invitation.repository";
import { sendSecurityNotice } from "@/modules/mailer/security-notice";
import { assertUserSeatAvailable } from "@/modules/subscriptions/subscription.users";
import { TRIAL_EMAIL_CHANGE_MESSAGE, TRIAL_USER_CREATION_MESSAGE } from "./user.trial-rules";
import * as userRepo from "./user.repository";
import * as userPlatform from "./user.platform";
import {
  canChangeRole,
  canEditProfileOf,
  canListUsers,
  canManageModuleAccess,
  canManageServiceAccount,
  canManageUsers,
  canViewSignatureOf,
} from "./user.permissions";
import {
  MAX_SIGNATURE_BYTES,
  SIGNATURE_MIME_TYPES,
  changeRoleSchema,
  createUserWithPasswordSchema,
  loginSchema,
  oauthEmailSchema,
  setActiveSchema,
  updateModuleAccessSchema,
  updateProfileSchema,
  updateUserSchema,
} from "./user.schema";
import type {
  AuthenticatedUser,
  UserCalendarOption,
  UserListItem,
  UserModuleAccessMap,
  UserProfileData,
} from "./user.types";

// Hash fittizio (password casuale) per equalizzare i tempi quando l'utente non
// esiste/è disattivato: evita l'enumerazione utenti via timing.
let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(`dummy:${Math.random()}:${Date.now()}`);
  }
  return dummyHashPromise;
}

/**
 * Profilo, firma e permessi sono dati della persona (`User` non ha azienda):
 * l'estensione non li filtra, quindi il confine tra aziende lo mette questo
 * controllo. Per sé stessi non serve: chi agisce è già membro dell'azienda.
 */
async function assertOrganizationMember(actor: AuthUser, userId: string): Promise<void> {
  if (userId === actor.id) return;
  if (!(await userRepo.findById(userId))) throw new NotFoundError("Utente non trovato");
}

/** Autentica con email/password. Non crea la sessione (lo fa la UI/API). */
export async function login(input: unknown): Promise<AuthenticatedUser> {
  const { email, password } = loginSchema.parse(input);
  const user = await userRepo.findByEmailWithSecret(email);
  if (!user || !user.isActive || user.deletedAt || !user.passwordHash || !user.role || !user.organizationId) {
    // Confronto comunque contro un hash fittizio: stesso costo temporale del
    // ramo "utente valido", così non si distingue un'email esistente.
    await verifyPassword(password, await dummyHash());
    throw new UnauthorizedError("Credenziali non valide");
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) throw new UnauthorizedError("Credenziali non valide");
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId,
    isActive: user.isActive,
  };
}

/**
 * Id di chi ha questa email e potrebbe entrare (attivo, non eliminato, con azienda), senza
 * guardare la password: serve al login per sapere se manca un secondo passo. Null se non c'e'.
 */
export async function findLoginUserId(emailInput: unknown): Promise<string | null> {
  const parsed = oauthEmailSchema.safeParse(emailInput);
  if (!parsed.success) return null;
  const user = await userRepo.findByEmailWithSecret(parsed.data);
  if (!user || !user.isActive || user.deletedAt || !user.role || !user.organizationId) return null;
  return user.id;
}

/** Ricostruisce dal database chi entra dopo il secondo passo (stessi requisiti di `login`, senza password). */
export async function loadLoginUser(userId: string): Promise<AuthenticatedUser | null> {
  const user = await findLoginIdentityById(userId);
  if (!user || !user.isActive || user.deletedAt || !user.role || !user.organizationId) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId,
    isActive: user.isActive,
  };
}

export async function listUsers(actor: AuthUser): Promise<UserListItem[]> {
  requirePermission(canListUsers(actor), "Non hai i permessi per vedere gli utenti");
  return userRepo.listUsers();
}

/**
 * `createMemberUser` gira su platformDb e salta i livelli della sola lettura del supporto (la guardia
 * del client app e la transazione in sola lettura): il rifiuto e' esplicito, con lo stesso errore.
 */
async function assertNotSupportReadOnly(): Promise<void> {
  if (await isReadOnlyContext()) throw new SupportReadOnlyError();
}

/**
 * M5: l'email ha gia' un account. Il messaggio chiaro vale fino a 5 volte al giorno per azienda,
 * poi diventa vago (l'owner che sonda indirizzi non impara piu' niente). Non ritorna mai.
 */
async function throwEmailTaken(organizationId: string, actorId: string): Promise<never> {
  const { detail } = await userPlatform.noteEmailProbe(organizationId, actorId);
  throw new ConflictError(detail ? "Email già registrata" : userPlatform.EMAIL_PROBE_VAGUE_MESSAGE);
}

/**
 * Le aziende nate dalla registrazione aperta e ancora in prova non creano utenti con una password
 * propria ne' cambiano l'email di un utente: l'indirizzo non e' verificato da chi lo scrive, e
 * chiunque potrebbe occupare l'email di un altro (il recupero password lo porterebbe
 * nell'azienda sbagliata). Lo stato si rilegge a ogni chiamata; la pagina Utenti lo usa per
 * disattivare i controlli con lo stesso testo.
 */
export async function isTrialUserRestricted(): Promise<boolean> {
  return isOpenSignupTrial(await currentOrganizationId());
}

/**
 * Creazione diretta dell'utente, con la password scelta da chi la crea. E' la voce secondaria
 * accanto all'invito per email e la puo' usare solo l'owner, per qualunque ruolo: creare un
 * accesso con una password nota a chi lo crea e' un'azione piu' forte di un invito, che invece
 * lascia la password a chi lo accetta. Un admin con "write" su users non la raggiunge.
 *
 * L'email si normalizza nello schema (`normalizeEmail`: spazi tolti, minuscolo) e l'unicita' si
 * controlla con una ricerca esatta su tutta la piattaforma, come per l'invito. Restano il limite utenti e la regola "una sola azienda
 * per utente" (un'email gia' registrata, anche in un'altra azienda, e' un conflitto).
 */
export async function createUserWithPassword(
  actor: AuthUser,
  input: unknown,
): Promise<UserListItem> {
  requirePermission(canManageUsers(actor), "Non hai i permessi per creare utenti");
  requirePermission(canChangeRole(actor), "Solo l'owner può creare un utente con una password");
  const data = createUserWithPasswordSchema.parse(input);
  await assertNotSupportReadOnly();
  const organizationId = await currentOrganizationId();
  if (await isOpenSignupTrial(organizationId)) throw new PermissionDeniedError(TRIAL_USER_CREATION_MESSAGE);
  if (await isEmailRegistered(data.email)) await throwEmailTaken(organizationId, actor.id);
  await assertUserSeatAvailable(organizationId);
  const passwordHash = await hashPassword(data.password);
  const { id } = await userPlatform.createMemberUser({
    organizationId,
    name: data.name,
    email: data.email,
    role: data.role,
    passwordHash,
    invoiceCurrentYear: new Date().getFullYear(),
  });
  const created = await userRepo.findById(id);
  if (!created) throw new NotFoundError("Utente non trovato");
  await writeAuditLog({
    userId: actor.id,
    action: "user.created_direct",
    entityType: "User",
    entityId: created.id,
    after: { name: created.name, email: created.email, role: created.role },
  });
  return created;
}

export async function updateUser(
  actor: AuthUser,
  input: unknown,
): Promise<UserListItem> {
  requirePermission(canManageUsers(actor), "Non hai i permessi per modificare gli utenti");
  const { userId, name: submittedName, email, role, isActive, newPassword } =
    updateUserSchema.parse(input);

  const target = await userRepo.findById(userId);
  if (!target) throw new NotFoundError("Utente non trovato");

  // Il nome di chi invita finisce nelle email degli inviti: un nome nuovo segue le regole della
  // registrazione. Quello gia' salvato, anche fuori regola ("Studio.it"), si puo' lasciare com'e'.
  const name = submittedName === target.name ? submittedName : plainName("Nome", NAME_MAX).parse(submittedName);

  // Un admin con "write" su users non deve poter toccare un owner (rischio
  // di lockout: disattivarlo, cambiargli email/password) — solo l'owner
  // stesso può modificare il proprio account da qui.
  if (target.role === Role.owner && actor.id !== target.id) {
    throw new PermissionDeniedError("Non puoi modificare l'account di un owner");
  }

  // Il cambio ruolo è una funzione a parte, sempre owner-only: canManageUsers
  // (livello "write" sul modulo) copre solo nome/email/password/isActive, non
  // permette a un admin di auto-promuoversi (o promuovere altri) passando da
  // qui invece che da changeRole.
  if (role !== target.role) {
    requirePermission(canChangeRole(actor), "Solo l'owner può cambiare i ruoli");
  }

  // Riattivare occupa un posto come un nuovo utente.
  if (isActive && !target.isActive) await assertUserSeatAvailable(await currentOrganizationId());

  // `email` esce dallo schema gia' in forma canonica e la ricerca e' esatta: `Mario@Rossi.it`
  // trova `mario@rossi.it` di un'altra azienda e il cambio si rifiuta.
  if (email !== target.email) {
    if (await isOpenSignupTrial(await currentOrganizationId())) {
      throw new PermissionDeniedError(TRIAL_EMAIL_CHANGE_MESSAGE);
    }
    const existingId = await userPlatform.findAccountIdByEmail(email);
    if (existingId && existingId !== userId) await throwEmailTaken(await currentOrganizationId(), actor.id);
  }

  let passwordHash: string | undefined;
  if (newPassword && newPassword.trim() !== "") {
    passwordHash = await hashPassword(newPassword);
  }

  // Retrocedere o disattivare un owner: stesso lock e stessa regola di uscita, changeRole e setActive.
  const organizationId = await currentOrganizationId();
  const updated = await transaction(async (tx) => {
    await lockOrganizationOwners(tx, organizationId);
    const fresh = await userRepo.findById(userId);
    if (!fresh) throw new NotFoundError("Utente non trovato");
    if (fresh.role === Role.owner && (role !== Role.owner || !isActive)) await assertAtLeastOneActiveOwner(tx, organizationId, userId);
    return userRepo.updateUser(userId, { name, email, role, isActive, passwordHash }, tx);
  });

  // Fuori dalla transazione e senza far fallire l'operazione: l'avviso e' best effort.
  if (passwordHash) await sendSecurityNotice(userId, "password_changed");

  if (target.role !== role) {
    await writeAuditLog({
      userId: actor.id,
      action: "user.role_changed",
      entityType: "User",
      entityId: userId,
      before: { name: target.name, role: target.role },
      after: { name, role },
    });
  }

  return updated;
}

export async function changeRole(
  actor: AuthUser,
  input: unknown,
): Promise<UserListItem> {
  requirePermission(canChangeRole(actor), "Solo l'owner può cambiare i ruoli");
  const { userId, role } = changeRoleSchema.parse(input);
  const target = await userRepo.findById(userId);
  if (!target) throw new NotFoundError("Utente non trovato");
  if (target.role === role) return target;

  // Lock per azienda sugli owner e controllo nella stessa transazione: un'uscita o una disattivazione in parallelo si serializza con questa.
  const organizationId = await currentOrganizationId();
  const updated = await transaction(async (tx) => {
    await lockOrganizationOwners(tx, organizationId);
    const fresh = await userRepo.findById(userId);
    if (!fresh) throw new NotFoundError("Utente non trovato");
    if (fresh.role === Role.owner && role !== Role.owner) await assertAtLeastOneActiveOwner(tx, organizationId, userId);
    return userRepo.updateRole(userId, role, tx);
  });
  await writeAuditLog({
    userId: actor.id,
    action: "user.role_changed",
    entityType: "User",
    entityId: userId,
    before: { name: target.name, role: target.role },
    after: { name: target.name, role },
  });
  return updated;
}

export async function setActive(
  actor: AuthUser,
  input: unknown,
): Promise<UserListItem> {
  requirePermission(canManageUsers(actor), "Non hai i permessi per attivare/disattivare utenti");
  const { userId, isActive } = setActiveSchema.parse(input);
  const target = await userRepo.findById(userId);
  if (!target) throw new NotFoundError("Utente non trovato");
  if (target.role === Role.owner && actor.id !== target.id) {
    throw new PermissionDeniedError("Non puoi disattivare l'account di un owner");
  }
  if (isActive && !target.isActive) await assertUserSeatAvailable(await currentOrganizationId());
  const organizationId = await currentOrganizationId();
  return transaction(async (tx) => {
    await lockOrganizationOwners(tx, organizationId);
    const fresh = await userRepo.findById(userId);
    if (!fresh) throw new NotFoundError("Utente non trovato");
    if (!isActive && fresh.role === Role.owner && fresh.isActive) await assertAtLeastOneActiveOwner(tx, organizationId, userId);
    return userRepo.setActive(userId, isActive, tx);
  });
}

/**
 * Nomi da mostrare su oggetti che l'attore vede gia' (autore, assegnatario,
 * emittente): tutti i membri dell'azienda, attivi o no, senza permesso di
 * lettura sugli utenti. I selettori restano su `listUserOptions`.
 */
export async function resolveUserNames(ids: string[]): Promise<Map<string, string>> {
  return userRepo.resolveUserNames(ids);
}

/** Nomi utenti per le dropdown (accessibile a tutti gli utenti attivi). */
export async function listUserOptions(
  actor: AuthUser,
): Promise<UserCalendarOption[]> {
  requirePermission(actor.isActive, "Accesso negato");
  return userRepo.listUserNames();
}

/**
 * Il service account delle integrazioni dell'azienda corrente, se esiste (lo
 * crea `scripts/seed-service-account.ts`, l'attivazione del connettore o il
 * primo token). `null` = non ancora creato.
 * Lo legge chi amministra le impostazioni: è lì che si emettono i suoi token.
 */
export async function getServiceAccount(actor: AuthUser): Promise<UserListItem | null> {
  requirePermission(hasModuleAccess(actor, "settings", "manage"));
  return userRepo.findByEmail(serviceAccountEmailFor(await currentOrganizationId()));
}

/**
 * Crea (o riallinea) il service account delle integrazioni dell'azienda
 * corrente (uno per azienda, email `serviceAccountEmailFor`) dalle
 * Impostazioni: stessa identità e stessa matrice di permessi di
 * `pnpm seed:service-account` (SERVICE_ACCOUNT_GRANTS in lib/service-account),
 * così i due percorsi non possono divergere. Owner-only: intesta un utente coi
 * permessi propri, quindi è equivalente a un cambio di permessi (vedi
 * canManageServiceAccount).
 *
 * Idempotente come lo script: rieseguirla non duplica l'utente e riallinea le
 * righe UserModuleAccess alla matrice, anche se nel frattempo qualcuno le ha
 * modificate a mano — qui la matrice è la fonte di verità.
 *
 * Se l'email è già di un utente che NON è un account macchina (caso limite:
 * una persona vera registrata su quell'indirizzo) si rifiuta invece di
 * silenziosamente riscriverne i permessi — quello va risolto a mano.
 */
export async function createServiceAccount(actor: AuthUser): Promise<UserListItem> {
  requirePermission(
    canManageServiceAccount(actor),
    "Solo l'owner può creare il service account",
  );

  await assertNotSupportReadOnly();
  const organizationId = await currentOrganizationId();
  const email = serviceAccountEmailFor(organizationId);
  const candidate = await userPlatform.findServiceAccountCandidate(email);
  if (candidate && !candidate.isServiceAccount) {
    throw new ConflictError(
      `Esiste già un utente con l'email ${email} che non è un account macchina: risolvi il conflitto a mano prima di crearlo da qui`,
    );
  }

  const isNew = !candidate;
  let account: UserListItem | null;
  if (candidate) {
    await userRepo.ensureMembership(candidate.id);
    account = await userRepo.findById(candidate.id);
  } else {
    const { id } = await userPlatform.createMemberUser({
      organizationId,
      name: SERVICE_ACCOUNT_NAME,
      email,
      passwordHash: null,
      role: Role.member,
      isServiceAccount: true,
      invoiceCurrentYear: new Date().getFullYear(),
    });
    account = await userRepo.findById(id);
  }
  if (!account) throw new NotFoundError("Service account non trovato");

  const grants = MODULE_KEYS.map((module) => ({
    module,
    level: SERVICE_ACCOUNT_GRANTS[module] ?? "none",
  }));
  await userRepo.setModuleAccess(account.id, grants, actor.id);

  if (isNew) {
    await writeAuditLog({
      userId: actor.id,
      action: "user.service_account_created",
      entityType: "User",
      entityId: account.id,
      after: { name: account.name, email: account.email },
    });
  }

  return account;
}

/**
 * Memoizzata per-richiesta: il layout dashboard e la pagina profilo/root la
 * chiamano entrambi nella stessa request con lo stesso (actor, targetUserId)
 * — senza cache() sarebbe una query duplicata ad ogni render.
 */
export const getProfile = cache(
  async (actor: AuthUser, targetUserId: string): Promise<UserProfileData | null> => {
    requirePermission(canEditProfileOf(actor, targetUserId));
    return userRepo.getProfile(targetUserId);
  },
);

export async function updateProfile(
  actor: AuthUser,
  targetUserId: string,
  input: unknown,
): Promise<UserProfileData> {
  requirePermission(canEditProfileOf(actor, targetUserId));
  await assertOrganizationMember(actor, targetUserId);
  const data = updateProfileSchema.parse(input);
  return userRepo.upsertProfile(targetUserId, data);
}

// --- Firma ------------------------------------------------------------------

/**
 * Indirizzo che serve la firma. Il `?v=` è la parte variabile della chiave:
 * sostituire la firma cambia indirizzo, e la cache del browser non mostra la
 * vecchia.
 */
export function signatureRouteUrl(userId: string, storageKey: string): string {
  const token = /signature-([A-Za-z0-9-]+)\./.exec(storageKey)?.[1] ?? storageKey;
  return `/api/v1/users/${encodeURIComponent(userId)}/signature?v=${encodeURIComponent(token)}`;
}

/** File in arrivo dalla card del profilo: già in memoria, non ancora validato. */
export interface SignatureUpload {
  mimeType: string;
  size: number;
  data: Buffer;
}

/**
 * Carica la firma di un utente, apposta poi in fondo ai preventivi di cui è
 * emittente. Stesso schema del logo della board (`setBrandLogo`): si scrive il
 * file nuovo, si aggiorna il profilo, si registra, e solo alla fine si
 * cancella il vecchio — un fallimento a metà lascia al più un file orfano.
 */
export async function setSignature(
  actor: AuthUser,
  targetUserId: string,
  file: SignatureUpload,
): Promise<UserProfileData> {
  requirePermission(canEditProfileOf(actor, targetUserId));
  await assertOrganizationMember(actor, targetUserId);

  if (!file.data || file.size <= 0) {
    throw new ValidationError("Nessun file selezionato");
  }
  if (!SIGNATURE_MIME_TYPES.includes(file.mimeType)) {
    throw new ValidationError("Formato firma non supportato: usa PNG, JPEG o WebP");
  }
  if (file.size > MAX_SIGNATURE_BYTES) {
    throw new ValidationError(`Firma troppo grande: massimo ${formatBytes(MAX_SIGNATURE_BYTES)}`);
  }
  if (!matchesImageSignature(file.mimeType, file.data)) {
    throw new ValidationError("Contenuto file non corrispondente al tipo dichiarato");
  }

  const before = await userRepo.getProfile(targetUserId);
  const provider = createStorageProvider();
  const key = userSignatureKey(await currentOrganizationId(), targetUserId, file.mimeType);
  await provider.put(key, file.data, file.mimeType);

  const after = await userRepo.setSignature(targetUserId, {
    signatureUrl: signatureRouteUrl(targetUserId, key),
    signatureStorageKey: key,
    signatureMimeType: file.mimeType,
  });
  await writeAuditLog({
    userId: actor.id,
    action: "user.signature_updated",
    entityType: "User",
    entityId: targetUserId,
    before: { signatureStorageKey: before?.signatureStorageKey ?? null },
    after: { signatureStorageKey: key },
  });
  await deleteSignatureObject(provider, before?.signatureStorageKey ?? null);
  return after;
}

/** Toglie la firma e cancella il file: i preventivi mostrano di nuovo lo spazio vuoto. */
export async function removeSignature(
  actor: AuthUser,
  targetUserId: string,
): Promise<UserProfileData> {
  requirePermission(canEditProfileOf(actor, targetUserId));
  await assertOrganizationMember(actor, targetUserId);
  const before = await userRepo.getProfile(targetUserId);
  const after = await userRepo.setSignature(targetUserId, {
    signatureUrl: null,
    signatureStorageKey: null,
    signatureMimeType: null,
  });
  await writeAuditLog({
    userId: actor.id,
    action: "user.signature_removed",
    entityType: "User",
    entityId: targetUserId,
    before: { signatureStorageKey: before?.signatureStorageKey ?? null },
    after: { signatureStorageKey: null },
  });
  await deleteSignatureObject(createStorageProvider(), before?.signatureStorageKey ?? null);
  return after;
}

/** Byte della firma, per la route che la serve. */
export async function readSignatureContent(
  actor: AuthUser,
  targetUserId: string,
): Promise<{ data: Buffer; mimeType: string }> {
  requirePermission(canViewSignatureOf(actor, targetUserId));
  const profile = await userRepo.getProfile(targetUserId);
  if (!profile?.signatureStorageKey || !profile.signatureMimeType) {
    throw new NotFoundError("Firma non trovata");
  }
  const data = await createStorageProvider().get(profile.signatureStorageKey);
  return { data, mimeType: profile.signatureMimeType };
}

/**
 * Cancella il vecchio file senza far fallire l'operazione: il profilo è già
 * aggiornato e non punta più lì. Un file rimasto è spazio da recuperare.
 */
async function deleteSignatureObject(
  provider: { delete: (key: string) => Promise<void> },
  key: string | null,
): Promise<void> {
  if (!key) return;
  try {
    await provider.delete(key);
  } catch (error) {
    console.error("[users] cancellazione vecchia firma fallita:", error);
  }
}

/** Livelli di accesso per-modulo di un utente. Solo owner (vedi user.permissions.ts). */
export async function getModuleAccess(
  actor: AuthUser,
  targetUserId: string,
): Promise<UserModuleAccessMap> {
  requirePermission(
    canManageModuleAccess(actor),
    "Solo l'owner può vedere i permessi per modulo",
  );
  return userRepo.getModuleAccess(targetUserId);
}

/**
 * Come getModuleAccess, per più utenti insieme (precaricamento per la
 * pagina lista). A differenza delle altre funzioni del modulo non lancia se
 * l'actor non è owner: è pensata per essere chiamata incondizionatamente da
 * un contesto già gated su isOwner (la UI della griglia permessi è owner-
 * only comunque) — ritorna semplicemente vuoto invece di un errore per un
 * non-owner, dato che qui non c'è alcuna azione da bloccare, solo dati da
 * non esporre.
 */
export async function listModuleAccessForUsers(
  actor: AuthUser,
  userIds: string[],
): Promise<Record<string, UserModuleAccessMap>> {
  if (!canManageModuleAccess(actor)) return {};
  return userRepo.getModuleAccessForUsers(userIds);
}

/**
 * Aggiorna i livelli di accesso per-modulo di un utente. Owner-only, sempre
 * — non passa mai da hasModuleAccess/UserModuleAccess (sarebbe circolare: la
 * funzione che concede i permessi non può dipendere dagli stessi permessi
 * che sta modificando). Il livello "manage" sul modulo "users" è bloccato a
 * priori: altrimenti un owner potrebbe (inavvertitamente o meno) concedere a
 * un admin la possibilità di modificare a sua volta la griglia permessi,
 * riaprendo il rischio di escalation che questa restrizione previene.
 */
export async function updateModuleAccess(
  actor: AuthUser,
  input: unknown,
): Promise<UserModuleAccessMap> {
  requirePermission(
    canManageModuleAccess(actor),
    "Solo l'owner può modificare i permessi per modulo",
  );
  const data = updateModuleAccessSchema.parse(input);

  const target = await userRepo.findById(data.userId);
  if (!target) throw new NotFoundError("Utente non trovato");
  if (target.role === Role.owner) {
    throw new PermissionDeniedError(
      "L'owner ha sempre accesso completo: non ha bisogno di permessi per modulo",
    );
  }
  const blocked = data.grants.find((g) => g.module === "users" && g.level === "manage");
  if (blocked) {
    throw new PermissionDeniedError(
      "Il livello \"gestione\" sul modulo Utenti non è mai assegnabile",
    );
  }

  const changedModules = data.grants.map((g) => g.module);
  const before = (await userRepo.getModuleAccess(data.userId)).filter((r) =>
    changedModules.includes(r.module),
  );

  await userRepo.setModuleAccess(data.userId, data.grants, actor.id);

  await writeAuditLog({
    userId: actor.id,
    action: "user.module_access_changed",
    entityType: "User",
    entityId: data.userId,
    before: { name: target.name, grants: before },
    after: { name: target.name, grants: data.grants },
  });

  return userRepo.getModuleAccess(data.userId);
}

/** Elenco dei moduli disponibili, per costruire la griglia permessi in UI. */
export function listModuleKeys() {
  return MODULE_KEYS;
}
