import { Prisma } from "@/generated/prisma/client";
import { platformDb, type PlatformDbClient } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { SECRET_NAME } from "@/modules/exports/export.rewrite";
import type { PlatformAuditAction } from "./platform-audit-actions";

/**
 * Registro delle azioni di piattaforma (`PlatformAuditLog`). Si scrive con `platformDb`: la tabella
 * non e' d'azienda e `hub_app` non ha privilegi. E' append-only per privilegi (`hub_platform` ha solo
 * SELECT e INSERT), senza trigger.
 */

export interface PlatformAuditEntry {
  /** Chi agisce dal pannello; `null` = azione di sistema (test, script). */
  actor: PlatformAdminActor | null;
  action: PlatformAuditAction;
  /** Azienda toccata, se c'e'. */
  organizationId?: string;
  entityType: string;
  entityId: string;
  reason?: string;
  before?: unknown;
  after?: unknown;
}

export type PlatformAuditClient = Pick<PlatformDbClient, "platformAuditLog">;

/** Toglie, a ogni livello, le chiavi con un nome da segreto: il registro non deve mai contenerle. */
export function stripSecretKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecretKeys);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !SECRET_NAME.test(key))
        .map(([key, v]) => [key, stripSecretKeys(v)]),
    );
  }
  return value;
}

function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return JSON.parse(JSON.stringify(stripSecretKeys(value))) as Prisma.InputJsonValue;
}

/** Stretta: propaga gli errori. Da usare nella stessa transazione dell'operazione (passando `client`). */
export async function recordPlatformAudit(entry: PlatformAuditEntry, client: PlatformAuditClient = platformDb): Promise<void> {
  await client.platformAuditLog.create({
    data: {
      actorUserId: entry.actor?.id ?? null,
      actorEmail: entry.actor?.email ?? null,
      action: entry.action,
      organizationId: entry.organizationId ?? null,
      entityType: entry.entityType,
      entityId: entry.entityId,
      reason: entry.reason ?? null,
      before: toJson(entry.before),
      after: toJson(entry.after),
    },
  });
}

/** Best effort, come `writeAuditLog`: se la scrittura fallisce lo registra in console e non rilancia. */
export async function writePlatformAudit(entry: PlatformAuditEntry, client?: PlatformAuditClient): Promise<void> {
  try {
    await recordPlatformAudit(entry, client);
  } catch (error) {
    console.error("[audit] scrittura del registro di piattaforma fallita:", error);
  }
}
