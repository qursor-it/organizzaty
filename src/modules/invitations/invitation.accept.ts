import { z } from "zod";
import type { Role } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { toModuleAccessMap } from "@/lib/access-control/core";
import { hashToken } from "@/lib/auth/token-hash";
import { UserLimitError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { NAME_MAX, plainName } from "@/lib/plain-name";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { assertUserSeatAvailable } from "@/modules/subscriptions/subscription.users";
import { newPasswordSchema } from "@/modules/users/user.schema";
import * as repo from "./invitation.accept.repository";
import { canGrantModuleAccess, canGrantRole, canManageInvitations } from "./invitation.permissions";
import { moduleAccessGrantSchema } from "./invitation.schema";

/**
 * Accettazione dell'invito con una password. Chi arriva dal link non ha una sessione ne' un'azienda
 * in contesto: tutto gira su `platformDb` (vedi `invitation.accept.repository.ts`). La persona
 * poi fa il login normale con le credenziali appena scelte: niente sessione aperta qui, un solo
 * posto crea sessioni (`signIn`) e con lui valgono il limite di tentativi e i controlli del login.
 */

export type InvitationPeek =
  | { state: "valid"; organizationName: string; inviterName: string; name: string; email: string; role: Role }
  | { state: "invalid" } // token sconosciuto (o non plausibile): non si dice altro
  | { state: "expired" | "used" | "revoked" }
  | { state: "email_taken" } // nel frattempo esiste un account con questa email
  | { state: "unavailable"; reason: "locked" | "seats" | "inviter" };

export type AcceptFailure = Exclude<InvitationPeek["state"], "valid"> | "weak_password" | "invalid_name";

export type AcceptResult = { ok: true; email: string } | { ok: false; state: AcceptFailure };

/** Il token del link: 43 caratteri base64url; il tetto evita di calcolare hash di input enormi. */
const tokenSchema = z.string().min(1).max(200);

/** Nome scelto da chi accetta: facoltativo, vuoto = quello dell'invito. */
// Finisce poi nelle email che questa persona manda con i suoi inviti: stesse regole della registrazione.
const nameSchema = plainName("Nome", NAME_MAX);

/** Il nome di chi accetta, se lo ha cambiato; altrimenti quello scritto da chi ha invitato. */
export function chosenName(raw: unknown, fallback: string): string {
  const parsed = nameSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

/** Permessi per modulo dell'invito: tiene solo quelli ancora validi, uno per modulo, mai "gestione utenti". */
function sanitizeGrants(raw: repo.InvitationForAccept["moduleAccess"]) {
  const seen = new Set<string>();
  const grants: repo.InvitationForAccept["moduleAccess"] = [];
  for (const item of raw) {
    const parsed = moduleAccessGrantSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.module)) continue;
    if (parsed.data.module === "users" && parsed.data.level === "manage") continue;
    seen.add(parsed.data.module);
    grants.push(parsed.data);
  }
  return grants;
}

/** Stato dell'invito prima di guardare azienda ed email; `null` = ancora utilizzabile. */
function terminalState(row: repo.InvitationForAccept, now: Date): "used" | "revoked" | "expired" | null {
  if (row.status === "accepted") return "used";
  if (row.status === "revoked") return "revoked";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return null;
}

/**
 * L'azienda puo' prendere un nuovo utente adesso? Si rilegge lo stato dal database (senza la
 * cache di 15 secondi) e si ricontrollano i posti: dall'invio qualcuno puo' aver riempito il
 * limite o l'azienda puo' essere scaduta, e la guardia di B3 sta sul client app, non su `platformDb`.
 */
async function availability(organizationId: string): Promise<"locked" | "seats" | null> {
  invalidateEntitlements(organizationId);
  if (!(await getEntitlements(organizationId)).writable) return "locked";
  try {
    await assertUserSeatAvailable(organizationId);
  } catch (error) {
    if (error instanceof UserLimitError) return "seats";
    throw error;
  }
  return null;
}

/**
 * Chi ha invitato puo' ancora farlo? L'invito vale quanto i permessi di chi lo ha creato: se nel
 * frattempo e' stato disattivato, tolto dall'azienda o declassato, il link non crea piu' niente
 * (altrimenti un ex co-owner si farebbe un secondo account owner prima di uscire). Stessa regola
 * dell'invio e del rinvio: gestire gli utenti, dare quel ruolo e quei permessi per modulo.
 * L'invito resta `pending` e non lo si revoca qui: torna valido se chi ha invitato riprende i
 * permessi, oppure se qualcuno che li ha lo rinvia (il rinvio lo rende chi invita), e l'elenco lo
 * mostra ancora.
 */
async function inviterStillAllowed(row: repo.InvitationForAccept): Promise<boolean> {
  // Invito della piattaforma: nessuna membership da guardare, vale finche' chi l'ha emesso e' amministratore.
  if (row.issuedByPlatform) return repo.isActivePlatformAdmin(row.invitedById);
  const inviter = await repo.findInviterMember(row.invitedById, row.organizationId);
  if (!inviter) return false;
  const actor = {
    id: inviter.id,
    role: inviter.role,
    isActive: inviter.isActive,
    moduleAccess: toModuleAccessMap(inviter.moduleAccess),
  };
  return canManageInvitations(actor) && canGrantRole(actor, row.role) && canGrantModuleAccess(actor, row.moduleAccess);
}

type Checked =
  | { ok: true; row: repo.InvitationForAccept }
  | { ok: false; peek: Exclude<InvitationPeek, { state: "valid" }> };

/** I controlli comuni a pagina e accettazione, nello stesso ordine: token, stato, azienda e posti, email. */
export async function checkInvitation(token: unknown, now: Date): Promise<Checked> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return { ok: false, peek: { state: "invalid" } };
  const row = await repo.findByTokenHash(hashToken(parsed.data));
  if (!row) return { ok: false, peek: { state: "invalid" } };

  const terminal = terminalState(row, now);
  if (terminal) return { ok: false, peek: { state: terminal } };

  const reason = await availability(row.organizationId);
  if (reason) return { ok: false, peek: { state: "unavailable", reason } };
  if (!(await inviterStillAllowed(row))) return { ok: false, peek: { state: "unavailable", reason: "inviter" } };

  if (await isEmailRegistered(row.email)) {
    // L'account puo' essere quello creato da un'accettazione appena finita di questo stesso invito: allora e' "usato".
    const again = await repo.findByTokenHash(hashToken(parsed.data));
    const used = again ? terminalState(again, now) : null;
    return { ok: false, peek: { state: used ?? "email_taken" } };
  }
  return { ok: true, row };
}

/**
 * Cosa mostrare alla pagina `/invito/<token>`: non consuma nulla. Per un token sconosciuto dice
 * solo `invalid`; nome dell'azienda e di chi ha invitato escono solo con un invito valido.
 */
export async function peekInvitation(token: string): Promise<InvitationPeek> {
  const checked = await checkInvitation(token, new Date());
  if (!checked.ok) return checked.peek;
  const { row } = checked;
  return {
    state: "valid",
    organizationName: row.organizationName,
    inviterName: row.inviterName,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

/**
 * Il tratto comune all'accettazione con password: presa dell'invito e creazione di
 * utente e membership in una transazione, poi la riga nel registro dell'azienda dell'invito, a
 * nome del nuovo utente. Mai il token ne' il suo hash. `passwordHash` nullo = account senza password.
 */
export async function completeAcceptance(
  row: repo.InvitationForAccept,
  input: { passwordHash: string | null; name: string; now: Date },
): Promise<{ ok: true } | { ok: false; state: Exclude<repo.AcceptOutcome["kind"], "accepted"> }> {
  const outcome = await repo.acceptInvitation({
    invitation: row,
    passwordHash: input.passwordHash,
    name: input.name,
    grants: sanitizeGrants(row.moduleAccess),
    now: input.now,
  });
  if (outcome.kind !== "accepted") return { ok: false, state: outcome.kind };

  await withOrganization(row.organizationId, () =>
    writeAuditLog({
      userId: outcome.userId,
      action: "invitation.accepted",
      entityType: "Invitation",
      entityId: row.id,
      after: { email: row.email, role: row.role },
      channel: "ui",
    }),
  );
  return { ok: true };
}

/**
 * Accetta l'invito: nascono utente, profilo e membership con il ruolo e i permessi dell'invito, e
 * l'invito passa ad `accepted`, tutto in una transazione. Con l'azienda bloccata o i posti pieni
 * risponde `unavailable` e l'invito resta `pending`; con un account gia' registrato per
 * quell'email `email_taken`, senza una seconda membership. La password debole non consuma l'invito.
 */
export async function acceptInvitationWithPassword(input: {
  token: unknown;
  password: unknown;
  name?: unknown;
}): Promise<AcceptResult> {
  const password = newPasswordSchema.safeParse(input.password);
  if (!password.success) return { ok: false, state: "weak_password" };

  // Col modulo si puo' correggere: un nome non ammesso e' un errore di campo, non un ripiego silenzioso.
  const chosen = nameSchema.safeParse(input.name);
  const nameGiven = typeof input.name === "string" && input.name.trim() !== "";
  if (nameGiven && !chosen.success) return { ok: false, state: "invalid_name" };

  const now = new Date();
  const checked = await checkInvitation(input.token, now);
  if (!checked.ok) return { ok: false, state: checked.peek.state };
  const { row } = checked;

  // L'hash (costoso) solo dopo i controlli a buon mercato: un token a caso non fa lavorare bcrypt.
  const outcome = await completeAcceptance(row, {
    passwordHash: await hashPassword(password.data),
    name: chosenName(input.name, row.name),
    now,
  });
  if (!outcome.ok) return outcome;
  return { ok: true, email: row.email };
}
