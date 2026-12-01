import { transaction } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { recordAudit } from "@/modules/audit/audit.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import { canEditSettings } from "@/modules/settings/settings.permissions";
import { changeInvoicingModeSchema, updateCompanyNumberingSchema } from "@/modules/settings/settings.schema";
import type { InvoicingMode } from "@/generated/prisma/client";
import * as invoiceRepo from "./invoice.repository";
import {
  formatInvoiceNumber,
  invoiceYear,
  invoiceYearStart,
  ORGANIZATION_NUMBERING_SCOPE,
} from "./invoice.numbering";
import { canChangeInvoicingMode } from "./invoice.permissions";

/**
 * Cambiare modalità spezzerebbe una numerazione fiscale a metà anno: si può solo
 * finché l'azienda non ha creato fatture nell'anno (il numero si riserva alla
 * creazione, quindi si contano tutte, anche cancellate). Il lock esclusivo sulla
 * riga delle impostazioni fa aspettare le fatture in corso (che hanno preso un
 * lock condiviso in `createInvoice`) e blocca le nuove finché non abbiamo finito:
 * il conteggio vale fino al commit.
 */
export async function changeInvoicingMode(actor: AuthUser, input: unknown) {
  requirePermission(canChangeInvoicingMode(actor), "Solo l'owner può cambiare la modalità di fatturazione");
  const { mode } = changeInvoicingModeSchema.parse(input);
  const year = invoiceYear();
  // La riga delle impostazioni deve esistere prima del lock.
  const settings = await settingsRepo.getOrCreate();
  if (mode === "azienda" && (!settings.companyLegalName || !settings.companyVatNumber)) {
    throw new ConflictError("Compila ragione sociale e partita IVA dell'azienda prima di fatturare come azienda");
  }

  return transaction(async (tx) => {
    const current = await settingsRepo.lockInvoicingMode(tx, "exclusive");
    if (current === mode) return settings;
    const created = await invoiceRepo.countCreatedBetween(invoiceYearStart(year), invoiceYearStart(year + 1), tx);
    if (created > 0) {
      throw new ConflictError(
        `Ci sono già ${created} fatture del ${year}: la modalità si cambia a inizio anno, per non spezzare la numerazione`,
      );
    }
    const after = await settingsRepo.setInvoicingMode(mode, actor.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "settings.invoicing_mode_changed",
        entityType: "AppSettings",
        entityId: after.organizationId,
        before: { invoicingMode: current },
        after: { invoicingMode: mode },
      },
      tx,
    );
    return after;
  });
}

/**
 * Prefisso e primo numero dell'anno della numerazione dell'azienda (per chi
 * arriva da un altro gestionale a metà anno). Solo finché l'azienda non ha
 * emesso con la sua numerazione quest'anno: dopo, il contatore è fiscale.
 */
export async function updateCompanyNumbering(actor: AuthUser, input: unknown) {
  requirePermission(canChangeInvoicingMode(actor), "Solo l'owner può cambiare la numerazione dell'azienda");
  const { prefix, nextSequence } = updateCompanyNumberingSchema.parse(input);
  const year = invoiceYear();
  await settingsRepo.getOrCreate();

  return transaction(async (tx) => {
    await settingsRepo.lockInvoicingMode(tx, "exclusive");
    const used = await invoiceRepo.countCreatedBetween(
      invoiceYearStart(year),
      invoiceYearStart(year + 1),
      tx,
      ORGANIZATION_NUMBERING_SCOPE,
    );
    if (used > 0) {
      throw new ConflictError("L'azienda ha già emesso fatture quest'anno: la numerazione non si cambia più");
    }
    const before = await settingsRepo.getOrCreate();
    const after = await settingsRepo.setCompanyNumbering({ prefix, year, nextSequence }, actor.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "settings.company_numbering_updated",
        entityType: "AppSettings",
        entityId: after.organizationId,
        before: { prefix: before.invoiceDefaultPrefix, year: before.invoiceCurrentYear, nextSequence: before.invoiceNextSequence },
        after: { prefix, year, nextSequence },
      },
      tx,
    );
    return after;
  });
}

/** Quello che la card delle impostazioni mostra: modalità, quante fatture bloccano il cambio, prossimo numero dell'azienda. */
export interface InvoicingState {
  mode: InvoicingMode;
  year: number;
  invoicesThisYear: number;
  /** Fatture dell'ambito azienda quest'anno: se > 0 la numerazione dell'azienda non si ritocca. */
  companyInvoicesThisYear: number;
  companyPrefix: string;
  companyNextNumber: string;
}

export async function getInvoicingState(actor: AuthUser): Promise<InvoicingState> {
  requirePermission(canEditSettings(actor), "Accesso negato");
  const year = invoiceYear();
  const [settings, invoicesThisYear, companyInvoicesThisYear] = await Promise.all([
    settingsRepo.getOrCreate(),
    invoiceRepo.countCreatedBetween(invoiceYearStart(year), invoiceYearStart(year + 1)),
    invoiceRepo.countCreatedBetween(
      invoiceYearStart(year),
      invoiceYearStart(year + 1),
      undefined,
      ORGANIZATION_NUMBERING_SCOPE,
    ),
  ]);
  const sequence = settings.invoiceCurrentYear === year ? settings.invoiceNextSequence : 1;
  return {
    mode: settings.invoicingMode,
    year,
    invoicesThisYear,
    companyInvoicesThisYear,
    companyPrefix: settings.invoiceDefaultPrefix,
    companyNextNumber: formatInvoiceNumber({ prefix: settings.invoiceDefaultPrefix, year, sequence }),
  };
}
