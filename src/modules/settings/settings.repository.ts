import { Prisma, type InvoicingMode } from "@/generated/prisma/client";
import { prisma, type DbClient, type TxClient } from "@/lib/db";
import { currentOrganizationId, withWriteExemption } from "@/lib/organization-context";
import type { ReservedSequence } from "@/modules/invoices/invoice.numbering";
import type { AppSettingsData, UpdateCompanyIdentityInput, UpdateSettingsInput } from "./settings.types";

type SettingsRow = Prisma.OrganizationSettingsGetPayload<true>;

function mapSettings(row: SettingsRow): AppSettingsData {
  return {
    ...row,
    quoteDefaultTaxRate: row.quoteDefaultTaxRate.toNumber(),
    marcaDaBolloAmount: row.marcaDaBolloAmount.toNumber(),
    marcaDaBolloThreshold: row.marcaDaBolloThreshold.toNumber(),
    companyContributoPrevidenzialeRate: row.companyContributoPrevidenzialeRate.toNumber(),
    revenueGoalAmount: row.revenueGoalAmount?.toNumber() ?? null,
  };
}

/**
 * Ritorna le impostazioni, creandole con i default se non esistono.
 *
 * Il caso normale è la riga già presente: una SELECT e basta. L'upsert è una
 * transazione (BEGIN, SELECT, SELECT, COMMIT) anche quando `update` è vuoto, e
 * questa funzione gira a ogni render del layout — prefetch dei link inclusi.
 */
export async function getOrCreate(): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const existing = await prisma.organizationSettings.findUnique({ where: { organizationId } });
  if (existing) return mapSettings(existing);

  try {
    // Creazione di default di sistema: passa anche con l'azienda bloccata (la pagina di blocco e il
    // layout leggono le impostazioni). Solo questa creazione, con `update` vuoto: ogni altra scrittura
    // delle impostazioni resta sotto la guardia.
    const row = await withWriteExemption("system", () =>
      prisma.organizationSettings.upsert({
        where: { organizationId },
        update: {},
        create: { organizationId },
      }),
    );
    return mapSettings(row);
  } catch (error) {
    // Con `update` vuoto Prisma non usa l'upsert nativo ma SELECT e INSERT:
    // più richieste insieme su un database nuovo (le 8 pagine del
    // riscaldamento al primo avvio) vedono tutte la riga mancante,
    // una la crea e le altre prendono P2002. La riga ora c'è: si rilegge.
    if (!isUniqueViolation(error)) throw error;
    return mapSettings(await prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId } }));
  }
}

/**
 * Le impostazioni dell'azienda, lette con il client dato (anche una transazione).
 * Senza creare la riga: dentro la fattura esiste già, la riserva del numero l'ha
 * appena aggiornata, e un upsert in transazione la romperebbe su un P2002.
 */
export async function read(db: DbClient = prisma): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  return mapSettings(await db.organizationSettings.findUniqueOrThrow({ where: { organizationId } }));
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export async function update(
  data: UpdateSettingsInput,
  updatedById: string | null,
): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const row = await prisma.organizationSettings.upsert({
    where: { organizationId },
    update: { ...data, updatedById },
    create: { organizationId, ...data, updatedById },
  });
  return mapSettings(row);
}

/** I tre campi del logo della board si muovono sempre insieme. */
export interface BrandLogoFields {
  brandLogoUrl: string | null;
  brandLogoStorageKey: string | null;
  brandLogoMimeType: string | null;
}

/**
 * Scrive (o azzera) il logo della board.
 *
 * Funzione a parte e non un `update` generico: i tre campi vanno cambiati
 * insieme e senza passare da `updateSettingsSchema`, che per `brandLogoUrl`
 * tratta la stringa vuota come "azzera" — qui il valore non arriva da un form.
 */
export async function setBrandLogo(
  fields: BrandLogoFields,
  updatedById: string | null,
): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const row = await prisma.organizationSettings.upsert({
    where: { organizationId },
    update: { ...fields, updatedById },
    create: { organizationId, ...fields, updatedById },
  });
  return mapSettings(row);
}

/**
 * Incrementa atomicamente il contatore "TASK-n" dell'azienda e ritorna il
 * numero da usare. Dentro la transazione della creazione del task: un
 * rollback non brucia il numero.
 */
export async function reserveTaskCodeSequence(
  db: DbClient = prisma,
  organizationId?: string,
): Promise<number> {
  organizationId ??= await currentOrganizationId();
  const row = await db.organizationSettings.update({
    where: { organizationId },
    data: { taskCodeNextSequence: { increment: 1 } },
    select: { taskCodeNextSequence: true },
  });
  // Il valore appena usato è quello prima dell'incremento.
  return row.taskCodeNextSequence - 1;
}

/** Incrementa atomicamente il contatore preventivi e ritorna il valore usato. */
export async function reserveQuoteSequence(): Promise<{
  prefix: string;
  includeYear: boolean;
  sequence: number;
}> {
  const organizationId = await currentOrganizationId();
  const row = await prisma.organizationSettings.update({
    where: { organizationId },
    data: { quoteNumberNextSequence: { increment: 1 } },
    select: {
      quoteNumberPrefix: true,
      quoteNumberIncludeYear: true,
      quoteNumberNextSequence: true,
    },
  });
  return {
    prefix: row.quoteNumberPrefix,
    includeYear: row.quoteNumberIncludeYear,
    // il valore appena usato è quello precedente all'incremento
    sequence: row.quoteNumberNextSequence - 1,
  };
}

/**
 * Legge la modalità di fatturazione e ne tiene il lock fino alla fine della
 * transazione. `organizationId` è esplicito: l'estensione non vede il SQL grezzo.
 *
 * - "share" (`FOR KEY SHARE`): chi crea una fattura. Più fatture insieme non si
 *   bloccano tra loro (il contatore le mette in fila da solo), ma il cambio di
 *   modalità aspetta che finiscano.
 * - "exclusive" (`FOR UPDATE`): chi cambia modalità o contatore dell'azienda.
 *   Aspetta le fatture in corso e le nuove aspettano lui.
 *
 * Non `FOR SHARE`: due fatture insieme prenderebbero entrambe il lock condiviso
 * e poi vorrebbero entrambe aggiornare la riga del contatore (modalità azienda),
 * ognuna in attesa dell'altra. `FOR KEY SHARE` non confligge con un UPDATE di
 * colonne che non sono chiave.
 */
export async function lockInvoicingMode(db: TxClient, lock: "share" | "exclusive"): Promise<InvoicingMode> {
  const organizationId = await currentOrganizationId();
  const rows =
    lock === "share"
      ? await db.$queryRaw<{ invoicingMode: InvoicingMode }[]>(
          Prisma.sql`SELECT "invoicingMode" FROM "OrganizationSettings" WHERE "organizationId" = ${organizationId} FOR KEY SHARE`,
        )
      : await db.$queryRaw<{ invoicingMode: InvoicingMode }[]>(
          Prisma.sql`SELECT "invoicingMode" FROM "OrganizationSettings" WHERE "organizationId" = ${organizationId} FOR UPDATE`,
        );
  // Senza riga (azienda nuova che non ha ancora aperto le impostazioni) vale il default.
  return rows[0]?.invoicingMode ?? "professionista";
}

/**
 * Come `reserveInvoiceSequence` della membership, sul contatore dell'azienda
 * (modalità azienda): azzeramento d'anno condizionato, poi incremento atomico,
 * dentro la transazione della fattura. Il prefisso è `invoiceDefaultPrefix`.
 */
export async function reserveInvoiceSequence(year: number, db: DbClient = prisma): Promise<ReservedSequence> {
  const organizationId = await currentOrganizationId();
  await db.organizationSettings.updateMany({
    where: { organizationId, OR: [{ invoiceCurrentYear: null }, { invoiceCurrentYear: { not: year } }] },
    data: { invoiceCurrentYear: year, invoiceNextSequence: 1 },
  });
  const row = await db.organizationSettings.update({
    where: { organizationId },
    data: { invoiceNextSequence: { increment: 1 } },
    select: { invoiceDefaultPrefix: true, invoiceNextSequence: true },
  });
  return { prefix: row.invoiceDefaultPrefix, year, sequence: row.invoiceNextSequence - 1 };
}

export async function setInvoicingMode(
  mode: InvoicingMode,
  updatedById: string,
  db: DbClient = prisma,
): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const row = await db.organizationSettings.upsert({
    where: { organizationId },
    update: { invoicingMode: mode, updatedById },
    create: { organizationId, invoicingMode: mode, updatedById },
  });
  return mapSettings(row);
}

/** Identità fiscale dell'azienda: i campi `company*` del form, nessun altro. */
export async function updateCompanyIdentity(
  data: UpdateCompanyIdentityInput,
  updatedById: string,
): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const row = await prisma.organizationSettings.upsert({
    where: { organizationId },
    update: { ...data, updatedById },
    create: { organizationId, ...data, updatedById },
  });
  return mapSettings(row);
}

/** Prefisso e primo numero dell'anno della numerazione dell'azienda. */
export async function setCompanyNumbering(
  fields: { prefix: string; year: number; nextSequence: number },
  updatedById: string,
  db: DbClient = prisma,
): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const data = {
    invoiceDefaultPrefix: fields.prefix,
    invoiceCurrentYear: fields.year,
    invoiceNextSequence: fields.nextSequence,
    updatedById,
  };
  const row = await db.organizationSettings.upsert({
    where: { organizationId },
    update: data,
    create: { organizationId, ...data },
  });
  return mapSettings(row);
}


/** Sostituisce l'elenco dei moduli spenti dell'azienda. */
export async function updateDisabledModules(disabledModules: string[], updatedById: string): Promise<AppSettingsData> {
  const organizationId = await currentOrganizationId();
  const row = await prisma.organizationSettings.upsert({
    where: { organizationId },
    update: { disabledModules, updatedById },
    create: { organizationId, disabledModules, updatedById },
  });
  return mapSettings(row);
}
