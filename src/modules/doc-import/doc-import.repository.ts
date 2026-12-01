import { prisma } from "@/lib/db";

/**
 * Unica query Prisma del modulo.
 *
 * `CollabDoc` non appartiene a nessun modulo di dominio: è l'infrastruttura
 * dell'editing realtime (vedi src/lib/collab/), condivisa da note, task,
 * preventivi e clienti, e nessun `*.repository.ts` esistente la possiede. Un
 * repository qui è la deroga minima alla regola "niente Prisma fuori dai
 * repository": tenerla in questo file la lascia comunque sotto il layer
 * previsto, invece di far parlare il service direttamente con Prisma.
 *
 * Perché serve: `Task.description` e `Note.content` sono campi Yjs. Scriverli
 * mentre esiste un CollabDoc per quel docName significa vederli sostituire dal
 * primo write-back del sidecar — nessuna eccezione, nessun log, dato perso.
 * L'import deve saperlo PRIMA di scrivere.
 */

/**
 * Quali docName hanno già un documento collaborativo. Una sola query per
 * l'intero import (fino a 51 docName), non una per task: la guardia non deve
 * costare N round-trip.
 *
 * I nomi si costruiscono con `buildDocName` di src/lib/collab/registry.ts
 * (`task:<id>:description`, `note:<id>`), mai a mano.
 */
export async function collabDocsExist(names: string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set();
  const rows = await prisma.collabDoc.findMany({
    where: { name: { in: names } },
    select: { name: true },
  });
  return new Set(rows.map((row) => row.name));
}
