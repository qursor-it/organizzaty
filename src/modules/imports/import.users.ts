import { randomUUID } from "node:crypto";
import type pg from "pg";
import { connect, q } from "@/modules/exports/export.scratch";
import { signatureRouteUrl } from "@/modules/users/user.service";

/**
 * Utenti e profilo dell'importazione (C3, task 7a). Tutto passa dal client della
 * transazione di copia (`withImportTransaction`), PRIMA di `asApp()`: `User` lo
 * inserisce solo la piattaforma e un fallimento lo annulla con le altre righe.
 */
export type ArchiveUser = { id: string; name: string; erasedAt: Date | null; createdAt: Date; updatedAt: Date };

/** Campi del `UserProfile` dell'owner dell'archivio che si possono fondere. */
export type ArchiveProfile = {
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  discordUserId: string | null;
  googleCalendarEmail: string | null;
  preferredTheme: string | null;
  signatureStorageKey: string | null;
  signatureMimeType: string | null;
};

export type UserPlan = { ownerArchiveId: string; others: ArchiveUser[]; ownerProfile: ArchiveProfile | null };

const LOCAL_OWNER = "local-owner";

/**
 * Owner = `manifest.ownerId` se c'e' nel temporaneo, altrimenti il primo utente con una
 * `Membership` owner, altrimenti `local-owner`. Si decide per id: l'email non conta mai
 * (un utente con `local-owner@x.it` resta un altro utente).
 */
export async function planUsers(scratchUrl: string, manifest: { ownerId: string | null }): Promise<UserPlan> {
  const c = await connect(scratchUrl);
  try {
    const users = (
      await c.query<ArchiveUser>(
        `SELECT id, name, "erasedAt", "createdAt", "updatedAt" FROM public.${q("User")} ORDER BY id`,
      )
    ).rows;
    let ownerArchiveId = LOCAL_OWNER;
    if (manifest.ownerId && users.some((u) => u.id === manifest.ownerId)) {
      ownerArchiveId = manifest.ownerId;
    } else {
      const r = await c.query<{ userId: string }>(
        `SELECT "userId" FROM public.${q("Membership")} WHERE role = 'owner' ORDER BY "userId" LIMIT 1`,
      );
      ownerArchiveId = r.rows[0]?.userId ?? LOCAL_OWNER;
    }
    const profile = await c.query<ArchiveProfile>(
      `SELECT "firstName", "lastName", "displayName", "discordUserId", "googleCalendarEmail",
              "preferredTheme"::text AS "preferredTheme", "signatureStorageKey", "signatureMimeType"
         FROM public.${q("UserProfile")} WHERE "userId" = $1`,
      [ownerArchiveId],
    );
    return {
      ownerArchiveId,
      others: users.filter((u) => u.id !== ownerArchiveId),
      ownerProfile: profile.rows[0] ?? null,
    };
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** Vecchio id -> nuovo id: l'owner va all'utente reale, ogni altro a un id nuovo. */
export function buildUserMap(plan: Pick<UserPlan, "ownerArchiveId" | "others">, realUserId: string): Map<string, string> {
  const map = new Map<string, string>([[plan.ownerArchiveId, realUserId]]);
  // Nessun helper cuid nel progetto: un UUID in minuscolo basta (l'id e' opaco).
  for (const u of plan.others) map.set(u.id, randomUUID());
  return map;
}

/**
 * Inserisce gli altri utenti (da `hub_platform`, prima di `asApp()`). Colonne per elenco
 * dichiarato: mai `passwordHash`, `isActive` attivo, TOTP o altro. Email `<id>@import.invalid`,
 * nessuna password, nessun `erasedFromOrganizationId`; disattivati, perche' non possono entrare.
 */
export async function insertImportedUsers(
  client: pg.Client,
  others: ArchiveUser[],
  userMap: Map<string, string>,
): Promise<void> {
  for (const u of others) {
    const id = userMap.get(u.id);
    if (!id) throw new Error(`Utente ${u.id} senza id nuovo nella mappa`);
    await client.query(
      `INSERT INTO public.${q("User")} (id, email, name, "isActive", "erasedAt", "erasedFromOrganizationId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, false, $4, NULL, $5, $6)`,
      [id, `${id}@import.invalid`.toLowerCase(), u.name, u.erasedAt, u.createdAt, u.updatedAt],
    );
  }
}

const PLAIN_FIELDS = ["firstName", "lastName", "displayName", "discordUserId", "googleCalendarEmail"] as const;

/**
 * Scelta 12: il profilo dell'utente reale vince, quello dell'archivio riempie solo i campi
 * vuoti. La firma (chiave, mime, indirizzo) solo se il reale non ne ha una; la chiave resta
 * quella dell'archivio (il task 8 riscrive le chiavi), l'indirizzo si ricostruisce sull'id reale.
 * Gli altri utenti non hanno `UserProfile`: l'interfaccia mostra `User.name`.
 */
export async function mergeOwnerProfile(
  client: pg.Client,
  realUserId: string,
  archive: ArchiveProfile | null,
): Promise<void> {
  if (!archive) return;
  const real = (
    await client.query<ArchiveProfile>(
      `SELECT "firstName", "lastName", "displayName", "discordUserId", "googleCalendarEmail",
              "preferredTheme"::text AS "preferredTheme", "signatureStorageKey", "signatureMimeType"
         FROM public.${q("UserProfile")} WHERE "userId" = $1`,
      [realUserId],
    )
  ).rows[0];
  if (!real) {
    const key = archive.signatureStorageKey;
    await client.query(
      `INSERT INTO public.${q("UserProfile")} (id, "userId", "firstName", "lastName", "displayName", "discordUserId",
              "googleCalendarEmail", "preferredTheme", "signatureStorageKey", "signatureMimeType", "signatureUrl", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text::public."Theme", $9, $10, $11, now())`,
      [
        randomUUID(), realUserId, archive.firstName, archive.lastName, archive.displayName, archive.discordUserId,
        archive.googleCalendarEmail, archive.preferredTheme, key, key ? archive.signatureMimeType : null,
        key ? signatureRouteUrl(realUserId, key) : null,
      ],
    );
    return;
  }
  const sets: string[] = [];
  const values: unknown[] = [realUserId];
  const set = (col: string, value: unknown, cast = "") => {
    values.push(value);
    sets.push(`${q(col)} = $${values.length}${cast}`);
  };
  for (const f of PLAIN_FIELDS) {
    if (!real[f]?.trim() && archive[f]?.trim()) set(f, archive[f]);
  }
  if (!real.preferredTheme && archive.preferredTheme) set("preferredTheme", archive.preferredTheme, `::text::public."Theme"`);
  if (!real.signatureStorageKey && archive.signatureStorageKey) {
    set("signatureStorageKey", archive.signatureStorageKey);
    set("signatureMimeType", archive.signatureMimeType);
    set("signatureUrl", signatureRouteUrl(realUserId, archive.signatureStorageKey));
  }
  if (!sets.length) return;
  await client.query(`UPDATE public.${q("UserProfile")} SET ${sets.join(", ")}, "updatedAt" = now() WHERE "userId" = $1`, values);
}
