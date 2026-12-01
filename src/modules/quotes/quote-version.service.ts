/**
 * Versioni immutabili del documento preventivo e PDF corrispondente (Fase 5b).
 *
 * File separato dal service del preventivo per la stessa ragione per cui esiste
 * `invoice.numbering.ts`: è un flusso con una vita sua (snapshot → copia degli
 * asset → stampa → registrazione), lungo quanto tutto il resto del modulo, e
 * mescolarlo alle CRUD renderebbe illeggibili entrambi.
 *
 * Idea portante: una versione è una FOTOGRAFIA. Congela il contenuto (snapshot
 * JSON) e le immagini (copie con chiave propria), così il PDF della versione 2
 * si può rifare fra tre anni identico a com'era, anche se nel frattempo il
 * cliente ha cambiato ragione sociale, il logo è stato sostituito e le fasi
 * riscritte. Per questo il renderer, in stampa, non legge MAI il preventivo
 * vivo: parte dallo snapshot (`buildViewModelFromSnapshot`).
 *
 * Nessun legame con lo stato del preventivo: "Genera versione" è un gesto
 * esplicito e non manda niente in "inviato". Chi cambia stato lo fa a parte,
 * come prima.
 */
import { displayUserName } from "@/lib/user-name";
import { transaction } from "@/lib/db";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { renderHtmlToPdf } from "@/lib/pdf/html-to-pdf";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { buildDocumentCss } from "@/lib/quote-doc/document-css";
import { resolveQuoteDocFont } from "@/lib/quote-doc/fonts";
import { renderQuoteDocumentPage } from "@/lib/quote-doc/render";
import { buildViewModelFromSnapshot } from "@/lib/quote-doc/view-model";
import { rateLimit, type RateLimitResult } from "@/lib/rate-limit";
import {
  createStorageProvider,
  quoteVersionAssetKey,
  type StorageProvider,
} from "@/lib/storage";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import type { ClientWithContacts } from "@/modules/clients/client.types";
import * as clientRepo from "@/modules/clients/client.repository";
import {
  getBrandLogo,
  getSettings,
} from "@/modules/settings/settings.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as userRepo from "@/modules/users/user.repository";
import {
  extensionForMimeType,
  pdfFontSources,
  readPublicAsset,
  toDataUri,
} from "./quote-version.assets";
import { canManageQuotes, canReadQuotes } from "./quote.permissions";
import { keyScopeOfSnapshot } from "./quote-version.keys";
import * as quoteRepo from "./quote.repository";
import { sanitizeSnapshotRichHtml } from "./quote.sanitize";
import { quoteVersionReadySchema } from "./quote.schema";
import { assertCanModifyAcceptedQuote, getQuoteIssuer } from "./quote.service";
import {
  QUOTE_TEMPLATE_LEGACY,
  type QuoteDocumentSnapshot,
  type QuotePdfData,
  type QuoteSnapshotAssets,
  type QuoteVersionAssetManifest,
  type QuoteVersionData,
  type QuoteVersionListItem,
  type QuoteWithLines,
} from "./quote.types";

/** Esito della generazione: il minimo che serve alla UI e all'API. */
export interface QuoteVersionResult {
  id: string;
  versionNumber: number;
  pdf: QuotePdfData;
}

// --- Tetto alle generazioni --------------------------------------------------

/**
 * Tetto per attore: quante generazioni può chiedere una persona in pochi
 * minuti. Ferma il loop accidentale (il doppio clic, il client che ritenta).
 */
const VERSION_RUNS_PER_ACTOR = 10;
const VERSION_WINDOW_PER_ACTOR_MS = 5 * 60 * 1000;

/**
 * Tetto per preventivo: quante versioni può accumulare UN documento in un'ora,
 * anche se a chiederle sono in due. Le versioni sono immutabili e non
 * eliminabili: quello che nasce resta.
 */
const VERSION_RUNS_PER_QUOTE = 20;
const VERSION_WINDOW_PER_QUOTE_MS = 60 * 60 * 1000;

/**
 * Consuma un posto nei due bucket della generazione documento. Ritorna
 * `ok: false` quando uno dei due è pieno, con l'attesa di quello che ha detto
 * no.
 *
 * Bucket CONDIVISO da creazione e rigenerazione: il lavoro costoso è lo stesso
 * (snapshot, copia degli asset, un Chromium che stampa, un PDF su storage) e
 * contarle separatamente raddoppierebbe il tetto reale. Due chiavi e non una
 * perché rispondono a due domande diverse — una persona non deve poter partire
 * a raffica, e un preventivo non deve poter crescere senza fine nemmeno a più
 * mani.
 *
 * La politica vive qui, accanto all'operazione che protegge; la traduzione in
 * risposta è di chi chiama (429 con Retry-After sull'API), come per l'import
 * documenti.
 *
 * L'ordine dei due bucket conta. Il bucket del preventivo si consuma SOLO se
 * l'attore ha ancora posto: una richiesta già respinta non produce documenti,
 * quindi non deve pesare sul contatore condiviso. Al contrario del login — dove
 * i tentativi sono essi stessi la minaccia — qui contare anche i rifiuti
 * lascerebbe a chi martella il potere di bloccare il preventivo per un'ora ai
 * colleghi, con una manciata di documenti prodotti.
 */
export async function consumeQuoteVersionRateLimit(
  actorId: string,
  quoteId: string,
): Promise<RateLimitResult> {
  const actor = await rateLimit(
    `quote-version:user:${actorId}`,
    VERSION_RUNS_PER_ACTOR,
    VERSION_WINDOW_PER_ACTOR_MS,
  );
  if (!actor.ok) return actor;

  return await rateLimit(
    `quote-version:quote:${quoteId}`,
    VERSION_RUNS_PER_QUOTE,
    VERSION_WINDOW_PER_QUOTE_MS,
  );
}

// --- Lettura -----------------------------------------------------------------

/**
 * Elenco delle versioni di un preventivo. È una LETTURA: chi può vedere il
 * preventivo può vederne la storia e scaricarne i PDF; generarne di nuove no.
 */
export async function listQuoteVersions(
  actor: AuthUser,
  quoteId: string,
): Promise<QuoteVersionListItem[]> {
  requirePermission(canReadQuotes(actor));
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");

  const rows = await quoteRepo.listQuoteVersionsWithPdf(quoteId);
  if (rows.length === 0) return [];

  // Nomi autore risolti in una query sola (QuoteVersion.createdById è una FK
  // libera, senza relation Prisma): un membro disattivato conserva il nome,
  // chi non è più membro mostra "Ex membro", la riga non sparisce.
  const names = await userRepo.resolveUserNames(
    rows.flatMap((row) => (row.createdById ? [row.createdById] : [])),
  );
  return rows.map((row) => ({
    id: row.id,
    versionNumber: row.versionNumber,
    templateId: row.templateId,
    createdAt: row.createdAt,
    createdById: row.createdById,
    createdByName: row.createdById ? displayUserName(names.get(row.createdById)) : null,
    hasPdf: row.pdf !== null,
    pdfFileName: row.pdf?.fileName ?? null,
    pdfFileSize: row.pdf?.fileSize ?? null,
  }));
}

/** Byte del PDF di una versione, per il download dalla route API. */
export async function getQuoteVersionPdfDownload(
  actor: AuthUser,
  quoteId: string,
  versionId: string,
): Promise<{ fileName: string; data: Buffer }> {
  requirePermission(canReadQuotes(actor));
  // Il preventivo PRIMA dei byte: `findById` filtra `deletedAt: null`, come in
  // `listQuoteVersions`. Senza questa riga il soft delete copriva l'elenco delle
  // versioni ma non il download, cioè l'unica parte del preventivo archiviato
  // che continuava a uscire — un file completo, e con il link ancora in giro.
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");

  // Ricerca per (quoteId, versionId): un id di versione da solo non basta ad
  // autorizzare il download del documento di un altro preventivo.
  const version = await quoteRepo.getQuoteVersion(quoteId, versionId);
  if (!version) throw new NotFoundError("Versione non trovata");
  const pdf = await quoteRepo.getPdfForVersion(version.id);
  if (!pdf) throw new NotFoundError("Questa versione non ha ancora un PDF");

  const provider = createStorageProvider();
  return { fileName: pdf.fileName, data: await provider.get(pdf.storageKey) };
}

// --- Generazione -------------------------------------------------------------

/**
 * Crea una nuova versione del documento e ne genera il PDF.
 *
 * L'ordine dei passaggi non è casuale ed è la parte che conta di più:
 *
 *  1. permessi, preventivo esistente, regola dei preventivi accettati, esclusi
 *     i legacy (che hanno il loro PDF pdf-lib e nessun documento da congelare);
 *  2. validazione SEVERA della bozza: un documento che va al cliente non può
 *     essere senza cliente, titolo o fasi;
 *  3. costruzione dello snapshot (contenuto) e del PIANO degli asset;
 *  4. **tx1**: inserimento della versione — il numero si assegna qui;
 *  5. copia degli asset (fuori transazione: sono scritture su storage, che una
 *     transazione di database non sa annullare);
 *  6. rendering e stampa;
 *  7. **tx2**: registrazione del PDF e del manifest.
 *
 * L'ordine non si può invertire: il numero di versione nasce in tx1, sotto
 * `@@unique([quoteId, versionNumber])`, ed entra nelle chiavi dei file (5-6).
 * Stampare prima e salvare poi avrebbe prodotto PDF senza versione, cioè file
 * scaricabili che nessuno può più ricostruire.
 *
 * Se però copia, stampa o archiviazione falliscono (sidecar spento, storage
 * giù), la versione appena nata si annulla nello stesso flusso
 * (`discardUnprintedVersion`): niente versioni senza PDF, e il tentativo dopo
 * riprende lo stesso numero. L'errore arriva a chi ha chiesto la versione.
 */
export async function createQuoteVersion(
  actor: AuthUser,
  quoteId: string,
): Promise<QuoteVersionResult> {
  // 1 — ammissibilità.
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, quote.status);
  if (quote.templateId === QUOTE_TEMPLATE_LEGACY) {
    throw new ValidationError(
      "I preventivi legacy usano il PDF classico: non hanno versioni del documento",
    );
  }

  // 2 — il documento è pronto per essere congelato?
  const [client, settings, issuer] = await Promise.all([
    clientRepo.findById(quote.clientId),
    getSettings(),
    getQuoteIssuer(quote.issuedByUserId),
  ]);
  assertVersionReady(quote, client);

  // 3 — contenuto congelato e piano degli asset. Il piano è separato dalla
  // copia perché le chiavi contengono il numero di versione, che si conosce
  // solo dopo tx1.
  const brand = {
    name: settings.brandName,
    logoUrl: settings.brandLogoUrl?.trim() || null,
    website: settings.brandWebsite,
    email: settings.brandEmail,
    phone: settings.brandPhone,
  };
  const snapshotIssuer = issuer
    ? {
        userId: issuer.userId,
        name: issuer.name,
        signatureStorageKey: issuer.signatureStorageKey,
        signatureMimeType: issuer.signatureMimeType,
      }
    : undefined;
  const content = {
    ...buildSnapshotContent(quote, client, brand),
    fontKey: resolveQuoteDocFont(settings.quoteFontFamily),
    ...(snapshotIssuer ? { issuer: snapshotIssuer } : {}),
  };
  const plan = await planAssets(
    client.logoAttachmentId,
    brand.logoUrl,
    snapshotIssuer,
    await currentOrganizationId(),
  );

  // 4 — tx1: il numero di versione nasce qui, e con lui le chiavi dei file.
  const version = await insertVersion(quoteId, content, plan, actor.id);

  // 5/6/7. Una versione senza PDF non deve restare: se qualcosa fallisce, si
  // annulla e l'errore risale.
  let pdf: QuotePdfData;
  try {
    pdf = await renderVersionPdf(actor, version, plan);
  } catch (error) {
    await discardUnprintedVersion(version, plan);
    throw error;
  }

  await writeAuditLog({
    userId: actor.id,
    action: "quote.version_created",
    entityType: "Quote",
    entityId: quoteId,
    after: { number: quote.number, versionNumber: version.versionNumber },
  });
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: quoteId,
    clientId: quote.clientId,
    type: "quote_version_created",
    title: `Preventivo ${quote.number}: versione ${version.versionNumber}`,
    createdById: actor.id,
  });

  return { id: version.id, versionNumber: version.versionNumber, pdf };
}

/**
 * Annulla una versione appena inserita in tx1 il cui PDF non è stato generato
 * o archiviato.
 *
 * È un HARD DELETE, e la giustificazione che CLAUDE.md (regola 3) chiede è
 * questa: non è una cancellazione decisa da qualcuno, è il rollback, fatto a
 * mano, di un'operazione non riuscita. La riga nasce in una transazione a sé
 * solo perché il numero di versione serve alle chiavi dei file e la stampa
 * non può stare dentro una transazione aperta. Per tutti gli altri la
 * versione non è mai esistita: nessun audit, nessuna timeline, nessun PDF,
 * nessun link. Un soft delete terrebbe occupato il numero (vincolo unique) e
 * lascerebbe un buco nella numerazione che il cliente vedrebbe. Il
 * repository, per sicurezza, non tocca una versione che ha un PDF.
 *
 * Prima i file, poi la riga: finché la riga c'è nessun'altra generazione può
 * prendere lo stesso numero, quindi la pulizia non cancella i file di
 * nessun altro. I file si tolgono best-effort: se lo storage è giù (spesso è
 * proprio la causa) restano orfani sotto chiavi che il tentativo dopo, con lo
 * stesso numero, riscrive. Anche l'eliminazione della riga non deve coprire
 * l'errore vero: se fallisce si registra nei log e la versione resta, senza
 * PDF, riparabile con `regenerateVersionPdf`.
 */
async function discardUnprintedVersion(
  version: QuoteVersionData,
  plan: AssetPlan,
): Promise<void> {
  const { id, quoteId, versionNumber } = version;
  const keys = [
    ...resolveKeys(plan, quoteId, versionNumber).map((asset) => asset.key),
    versionPdfKey(plan, quoteId, versionNumber),
  ];
  try {
    const provider = createStorageProvider();
    await Promise.all(keys.map((key) => provider.delete(key).catch(() => {})));
  } catch {
    // Storage non configurato: nessun file da togliere.
  }
  try {
    await quoteRepo.deleteUnprintedQuoteVersion(id);
  } catch (error) {
    console.error(`[quote-version] versione ${id} senza PDF non annullata:`, error);
  }
}

/**
 * Rifà il PDF di una versione che ne è rimasta priva: versioni nate prima che
 * la generazione fallita si annullasse da sola, o il cui annullamento non è
 * riuscito (vedi `discardUnprintedVersion`).
 *
 * Non è un "rigenera" nel senso di "cambia": lo snapshot è immutabile e il
 * template è quello registrato sulla versione, quindi stesso snapshot ⇒ stesso
 * HTML ⇒ stesso documento. Proprio perché l'esito è identico, una versione che
 * il PDF ce l'ha già non si tocca: sarebbe riscrivere un file che qualcuno può
 * aver già mandato al cliente.
 */
export async function regenerateVersionPdf(
  actor: AuthUser,
  quoteId: string,
  versionId: string,
): Promise<QuoteVersionResult> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, quote.status);

  const version = await quoteRepo.getQuoteVersion(quoteId, versionId);
  if (!version) throw new NotFoundError("Versione non trovata");
  if (await quoteRepo.getPdfForVersion(version.id)) {
    throw new ConflictError("Questa versione ha già un PDF");
  }

  // Il piano si ricostruisce dallo SNAPSHOT, non dal preventivo di oggi: è
  // ciò che rende deterministica la rigenerazione.
  const plan = await planAssets(
    version.snapshot.client.logoAttachmentId,
    version.snapshot.brand.logoUrl,
    version.snapshot.issuer,
    keyScopeOfSnapshot(version.snapshot.assets, await currentOrganizationId()),
  );
  const pdf = await renderVersionPdf(actor, version, plan);
  // Nessun audit qui: la versione è già registrata da `quote.version_created`
  // e il contenuto non cambia — questa è una riparazione, non una decisione.
  return { id: version.id, versionNumber: version.versionNumber, pdf };
}

// --- Passaggi 2-7 ------------------------------------------------------------

/**
 * Validazione severa della bozza. Raccoglie TUTTI i problemi e li mostra in un
 * messaggio solo: chi preme "Genera versione" deve vedere in una volta cosa
 * manca, non scoprirlo un campo alla volta.
 *
 * Il cliente mancante finisce qui dentro (e non in un NotFoundError) di
 * proposito: dal punto di vista di chi usa l'editor è un campo da sistemare
 * come gli altri, non una risorsa che non esiste.
 */
function assertVersionReady(
  quote: QuoteWithLines,
  client: ClientWithContacts | null,
): asserts client is ClientWithContacts {
  const result = quoteVersionReadySchema.safeParse({
    clientId: quote.clientId,
    clientExists: client !== null,
    title: quote.title ?? "",
    lines: quote.lines.map((l) => ({ title: l.title, unitPrice: l.unitPrice })),
  });
  if (result.success) return;

  const missing = [...new Set(result.error.issues.map((i) => i.message))];
  throw new ValidationError(
    `Il preventivo non è completo: ${missing.join("; ")}.`,
    { missing },
  );
}

/** Data → stringa ISO, o `null`: nello snapshot non entrano mai oggetti Date. */
function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/**
 * Contenuto dello snapshot: tutto ciò che il renderer stamperà, copiato per
 * valore. Gli `assets` non ci sono ancora — le loro chiavi contengono il
 * numero di versione, che esiste solo dopo l'inserimento.
 */
function buildSnapshotContent(
  quote: QuoteWithLines,
  client: ClientWithContacts,
  brand: QuoteDocumentSnapshot["brand"],
): Omit<QuoteDocumentSnapshot, "assets"> {
  return {
    templateId: quote.templateId,
    currency: quote.currency,
    number: quote.number,
    title: quote.title,
    subtitle: quote.subtitle,
    subject: quote.subject,
    introHtml: quote.introHtml,
    status: quote.status,
    issueDate: iso(quote.issueDate),
    validUntil: iso(quote.validUntil),
    totals: {
      subtotalAmount: quote.subtotalAmount,
      discountAmount: quote.discountAmount,
      taxRate: quote.taxRate,
      taxAmount: quote.taxAmount,
      contributoPrevidenzialeRate: quote.contributoPrevidenzialeRate,
      contributoPrevidenzialeAmount: quote.contributoPrevidenzialeAmount,
      marcaDaBolloApplied: quote.marcaDaBolloApplied,
      marcaDaBolloAmount: quote.marcaDaBolloAmount,
      totalAmount: quote.totalAmount,
    },
    lines: [...quote.lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        title: l.title,
        subtitle: l.subtitle,
        deliverable: l.deliverable,
        descriptionHtml: l.descriptionHtml,
        description: l.description,
        effortDays: l.effortDays,
        position: l.position,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        discountAmount: l.discountAmount,
        lineTotal: l.lineTotal,
      })),
    clauses: [...quote.clauses]
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ title: c.title, bodyHtml: c.bodyHtml, position: c.position })),
    timelineItems: quote.timelineItems,
    sections: quote.sectionsConfig,
    // Anagrafica copiata: l'indirizzo di oggi resta quello del documento.
    client: {
      name: client.name,
      vatNumber: client.vatNumber,
      taxCode: client.taxCode,
      addressLine1: client.addressLine1,
      addressLine2: client.addressLine2,
      city: client.city,
      postalCode: client.postalCode,
      province: client.province,
      country: client.country,
      logoAttachmentId: client.logoAttachmentId,
    },
    brand,
  };
}

/** Ruolo di un asset nel documento. */
type AssetRole = "clientLogo" | "brandLogo" | "issuerSignature";

/** Da dove si prendono i byte originali di un asset. */
type AssetSource =
  | { kind: "storage"; storageKey: string }
  | { kind: "public"; urlPath: string };

interface PlannedAsset {
  role: AssetRole;
  fileName: string;
  mimeType: string;
  source: AssetSource;
}

interface AssetPlan {
  assets: PlannedAsset[];
  /** URL esterno del logo di brand: registrato e mai scaricato. */
  brandLogoExternalUrl?: string;
  /**
   * Prefisso delle chiavi di questa versione: l'azienda (versioni nuove) o
   * `null` (versioni nate prima della multi-azienda, vedi keyScopeOfSnapshot).
   */
  keyScope: string | null;
}

/**
 * Decide COSA copiare, senza ancora copiare niente. Deterministico rispetto ai
 * suoi due input (id dell'allegato-logo del cliente, URL del logo di brand):
 * è la stessa funzione che la rigenerazione richiama a partire dallo snapshot.
 *
 * Un logo mancante o cestinato semplicemente non entra nel piano: il documento
 * esce senza quel marchio, non in errore.
 */
async function planAssets(
  clientLogoAttachmentId: string | null,
  brandLogoUrl: string | null,
  issuer: QuoteDocumentSnapshot["issuer"] | undefined,
  keyScope: string | null,
): Promise<AssetPlan> {
  const assets: PlannedAsset[] = [];
  const plan: AssetPlan = { assets, keyScope };

  if (clientLogoAttachmentId) {
    const attachment = await attachmentRepo.findById(clientLogoAttachmentId);
    if (attachment) {
      assets.push({
        role: "clientLogo",
        fileName: `client-logo${extensionForMimeType(attachment.mimeType)}`,
        mimeType: attachment.mimeType,
        source: { kind: "storage", storageKey: attachment.storageKey },
      });
    }
  }

  const brandUrl = brandLogoUrl?.trim();
  if (brandUrl) {
    const brandAsset = await planBrandLogo(brandUrl);
    if (brandAsset === "external") plan.brandLogoExternalUrl = brandUrl;
    else if (brandAsset) assets.push(brandAsset);
  }

  // Firma dell'emittente: un file nostro sullo storage, copiato nella versione
  // come i loghi — se domani cambia la firma, il PDF di oggi resta quello.
  if (issuer?.signatureStorageKey && issuer.signatureMimeType) {
    assets.push({
      role: "issuerSignature",
      fileName: `issuer-signature${extensionForMimeType(issuer.signatureMimeType)}`,
      mimeType: issuer.signatureMimeType,
      source: { kind: "storage", storageKey: issuer.signatureStorageKey },
    });
  }

  return plan;
}

/** `/api/v1/attachments/<id>/preview`: la forma con cui l'app serve un allegato. */
const ATTACHMENT_PREVIEW_URL = /^\/api\/v1\/attachments\/([A-Za-z0-9_-]+)\/preview$/;

/**
 * `/api/v1/settings/brand-logo`: la forma con cui l'app serve il logo caricato
 * dalla pagina Impostazioni, con o senza `?org=<azienda>&v=<versione>` (i
 * vecchi indirizzi salvati non hanno `org`). La query string non fa parte
 * dell'identità dell'asset: il file è quello dell'azienda corrente, e qui si
 * ignora.
 */
const BRAND_LOGO_URL = /^\/api\/v1\/settings\/brand-logo(?:\?.*)?$/;

async function planBrandLogo(
  url: string,
): Promise<PlannedAsset | "external" | null> {
  const preview = ATTACHMENT_PREVIEW_URL.exec(url);
  if (preview) {
    const attachment = await attachmentRepo.findById(preview[1]);
    return attachment
      ? {
          role: "brandLogo",
          fileName: `brand-logo${extensionForMimeType(attachment.mimeType)}`,
          mimeType: attachment.mimeType,
          source: { kind: "storage", storageKey: attachment.storageKey },
        }
      : null;
  }

  // Logo caricato dalle Impostazioni: un file nostro, quindi si copia nella
  // versione come qualunque altro asset — niente rete, e la stampa continua a
  // essere autoportante. La copia è anche ciò che rende la versione una
  // fotografia: se domani la board cambia logo, il PDF di oggi resta quello di
  // oggi.
  if (BRAND_LOGO_URL.test(url)) {
    const logo = await getBrandLogo();
    return logo
      ? {
          role: "brandLogo",
          fileName: `brand-logo${extensionForMimeType(logo.mimeType)}`,
          mimeType: logo.mimeType,
          source: { kind: "storage", storageKey: logo.storageKey },
        }
      : null;
  }

  // URL ESTERNO: non si scarica, mai. Un indirizzo scritto a mano nelle
  // impostazioni diventerebbe una richiesta in uscita fatta dal server con la
  // sua rete interna (SSRF) — si registra soltanto che era così, e in stampa
  // il marchio degrada sul nome dell'emittente in testo.
  if (/^https?:\/\//i.test(url)) return "external";

  // Percorso servito da `public/` (il marchio incluso nel bundle, di norma).
  const file = await readPublicAsset(url);
  return file
    ? {
        role: "brandLogo",
        fileName: `brand-logo${extensionForMimeType(file.mimeType)}`,
        mimeType: file.mimeType,
        source: { kind: "public", urlPath: url },
      }
    : null;
}

/** Piano + numero di versione → chiavi definitive. Pura e ripetibile. */
function resolveKeys(
  plan: AssetPlan,
  quoteId: string,
  versionNumber: number,
): { role: AssetRole; key: string; mimeType: string; source: AssetSource }[] {
  return plan.assets.map((asset) => ({
    role: asset.role,
    key: quoteVersionAssetKey(plan.keyScope, quoteId, versionNumber, asset.fileName),
    mimeType: asset.mimeType,
    source: asset.source,
  }));
}

function snapshotAssets(
  plan: AssetPlan,
  quoteId: string,
  versionNumber: number,
): QuoteSnapshotAssets {
  const assets: QuoteSnapshotAssets = {};
  for (const asset of resolveKeys(plan, quoteId, versionNumber)) {
    switch (asset.role) {
      case "clientLogo":
        assets.clientLogoKey = asset.key;
        assets.clientLogoMimeType = asset.mimeType;
        break;
      case "brandLogo":
        assets.brandLogoKey = asset.key;
        assets.brandLogoMimeType = asset.mimeType;
        break;
      case "issuerSignature":
        assets.issuerSignatureKey = asset.key;
        assets.issuerSignatureMimeType = asset.mimeType;
        break;
    }
  }
  if (plan.brandLogoExternalUrl) {
    assets.brandLogoExternalUrl = plan.brandLogoExternalUrl;
  }
  return assets;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * tx1 — inserisce la versione con il numero successivo.
 *
 * `max(versionNumber) + 1` NON è sicuro sotto READ COMMITTED: due generazioni
 * simultanee leggono lo stesso massimo anche stando ognuna nella sua
 * transazione. Il vincolo vero è `@@unique([quoteId, versionNumber])` a
 * livello di database; qui si intercetta la sua violazione e si riprova UNA
 * volta con un numero fresco. Una sola: se accade due volte di fila non è più
 * una corsa fra due salvataggi, è qualcosa che non va e deve emergere.
 */
async function insertVersion(
  quoteId: string,
  content: Omit<QuoteDocumentSnapshot, "assets">,
  plan: AssetPlan,
  userId: string,
): Promise<QuoteVersionData> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(async (tx) => {
        const versionNumber = await quoteRepo.nextVersionNumber(quoteId, tx);
        const assets = snapshotAssets(plan, quoteId, versionNumber);
        return quoteRepo.createQuoteVersion(
          {
            quoteId,
            versionNumber,
            snapshot: { ...content, assets },
            templateId: content.templateId,
            // Il manifest nasce con le chiavi PREVISTE e `copied: false`: la
            // copia avviene fuori transazione, e finché non è avvenuta il
            // registro non deve affermare che i byte ci sono.
            assetManifest: buildManifest(plan, quoteId, versionNumber, new Map()),
            createdById: userId,
          },
          tx,
        );
      });
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/** Byte copiati per ogni ruolo, indicizzati come li vuole il rendering. */
type CopiedAssets = Map<AssetRole, { key: string; mimeType: string; data: Buffer }>;

function buildManifest(
  plan: AssetPlan,
  quoteId: string,
  versionNumber: number,
  copied: CopiedAssets,
): QuoteVersionAssetManifest {
  const manifest: QuoteVersionAssetManifest = {};
  for (const asset of resolveKeys(plan, quoteId, versionNumber)) {
    const done = copied.get(asset.role);
    manifest[asset.role] = {
      key: asset.key,
      mimeType: asset.mimeType,
      size: done?.data.length ?? 0,
      copied: done !== undefined,
    };
  }
  if (plan.brandLogoExternalUrl) {
    manifest.brandLogoExternalUrl = plan.brandLogoExternalUrl;
  }
  return manifest;
}

/**
 * Passaggio 5 — copia degli asset dentro la versione.
 *
 * Le scritture sono idempotenti (stessa chiave, sovrascrittura): rigenerare
 * non lascia dietro file orfani. Se la sorgente non c'è più (allegato
 * cestinato dopo la creazione della versione) si ripiega sulla copia della
 * versione stessa: è esattamente ciò che il versioning serve a garantire.
 */
async function copyAssets(
  provider: StorageProvider,
  quoteId: string,
  versionNumber: number,
  plan: AssetPlan,
): Promise<CopiedAssets> {
  const copied: CopiedAssets = new Map();
  for (const asset of resolveKeys(plan, quoteId, versionNumber)) {
    const data = await loadAssetBytes(provider, asset.source, asset.key);
    if (!data) continue;
    await provider.put(asset.key, data, asset.mimeType);
    copied.set(asset.role, { key: asset.key, mimeType: asset.mimeType, data });
  }
  return copied;
}

async function loadAssetBytes(
  provider: StorageProvider,
  source: AssetSource,
  fallbackKey: string,
): Promise<Buffer | null> {
  try {
    const data =
      source.kind === "storage"
        ? await provider.get(source.storageKey)
        : ((await readPublicAsset(source.urlPath))?.data ?? null);
    if (data) return data;
  } catch {
    // Sorgente irraggiungibile: si prova la copia della versione, sotto.
  }
  try {
    return await provider.get(fallbackKey);
  } catch {
    return null;
  }
}

/**
 * Passaggi 5-7: copia degli asset, stampa, registrazione. Condivisi da
 * creazione e rigenerazione — è ciò che rende le due strade lo stesso
 * documento.
 */
async function renderVersionPdf(
  actor: AuthUser,
  version: QuoteVersionData,
  plan: AssetPlan,
): Promise<QuotePdfData> {
  const { quoteId, versionNumber, snapshot } = version;
  const provider = createStorageProvider();

  // 5 — asset della versione.
  const copied = await copyAssets(provider, quoteId, versionNumber, plan);
  const clientLogo = copied.get("clientLogo");
  const brandLogo = copied.get("brandLogo");
  const issuerSignature = copied.get("issuerSignature");

  // 6 — rendering. Il documento è AUTOPORTANTE: CSS inline, font e immagini in
  // data-URI. Il sidecar è un container separato senza accesso al nostro disco
  // e senza rete verso l'app: qualunque riferimento esterno uscirebbe vuoto.
  //
  // I frammenti rich-text si ri-sanitizzano QUI, non nel renderer: a valle c'è
  // un Chromium che esegue questo HTML, e uno snapshot congelato può essere più
  // vecchio del sanitizer di scrittura (vedi sanitizeSnapshotRichHtml). Lo
  // snapshot su disco non cambia: si stampa una copia pulita.
  const vm = buildViewModelFromSnapshot(sanitizeSnapshotRichHtml(snapshot), {
    clientLogoSrc: clientLogo ? toDataUri(clientLogo.data, clientLogo.mimeType) : null,
    brandLogoSrc: brandLogo ? toDataUri(brandLogo.data, brandLogo.mimeType) : null,
    issuerSignatureSrc: issuerSignature
      ? toDataUri(issuerSignature.data, issuerSignature.mimeType)
      : null,
  });
  // Il font è quello congelato nello snapshot: rigenerare una versione vecchia
  // non la sposta sul font scelto oggi.
  const fontKey = resolveQuoteDocFont(snapshot.fontKey);
  const html = renderQuoteDocumentPage(
    vm,
    buildDocumentCss(await pdfFontSources(fontKey), fontKey),
  );
  const bytes = await renderHtmlToPdf(html);

  const pdfKey = versionPdfKey(plan, quoteId, versionNumber);
  await provider.put(pdfKey, Buffer.from(bytes), "application/pdf");

  // 7 — tx2: il PDF esiste, ora lo si registra insieme al manifest aggiornato.
  const fileName = `preventivo-${snapshot.number}-v${versionNumber}.pdf`;
  const pdfVersion = await resolvePdfVersion(quoteId, versionNumber);
  return transaction(async (tx) => {
    const record = await quoteRepo.addPdf(
      {
        quoteId,
        quoteVersionId: version.id,
        version: pdfVersion,
        fileName,
        storageBackend: provider.backend,
        storageKey: pdfKey,
        fileSize: bytes.length,
        generatedById: actor.id,
      },
      tx,
    );
    // Il manifest è metadato operativo, non contenuto: aggiornarlo dice "i
    // byte ci sono davvero" e non intacca l'immutabilità dello snapshot.
    await quoteRepo.updateVersionAssetManifest(
      version.id,
      buildManifest(plan, quoteId, versionNumber, copied),
      tx,
    );
    return record;
  });
}

/** Chiave del PDF di una versione: la stessa a ogni ristampa. */
function versionPdfKey(plan: AssetPlan, quoteId: string, versionNumber: number): string {
  return quoteVersionAssetKey(plan.keyScope, quoteId, versionNumber, "document.pdf");
}

/**
 * Numero da scrivere in `QuotePdf.version`. Di norma è il numero della
 * versione, e i due contatori restano allineati. Il posto però può essere già
 * occupato dal PDF legacy per-preventivo (`generateQuotePdfDocument`), che
 * condivide la stessa colonna e lo stesso `@@unique([quoteId, version])`: in
 * quel caso si prende il primo libero, perché il legame vero fra PDF e
 * versione è `quoteVersionId`, non questo numero.
 */
async function resolvePdfVersion(
  quoteId: string,
  versionNumber: number,
): Promise<number> {
  const taken = await quoteRepo.getPdfByVersion(quoteId, versionNumber);
  return taken ? (await quoteRepo.latestPdfVersion(quoteId)) + 1 : versionNumber;
}
