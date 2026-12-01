import type { z } from "zod";
import type { QuoteStatus } from "@/generated/prisma/client";
import type { QuoteDocFontKey } from "@/lib/quote-doc/fonts";
import type {
  createQuoteSchema,
  listQuotesQuerySchema,
  quoteClauseSchema,
  quoteClauseTemplateCreateSchema,
  quoteClauseTemplateUpdateSchema,
  sectionConfigSchema,
  sectionKeySchema,
  timelineItemSchema,
  updateQuoteDocumentSchema,
} from "./quote.schema";

export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;
export type ListQuotesQuery = z.infer<typeof listQuotesQuerySchema>;
export type UpdateQuoteDocumentInput = z.infer<typeof updateQuoteDocumentSchema>;
export type QuoteClauseInput = z.infer<typeof quoteClauseSchema>;
export type QuoteClauseTemplateCreateInput = z.infer<
  typeof quoteClauseTemplateCreateSchema
>;
export type QuoteClauseTemplateUpdateInput = z.infer<
  typeof quoteClauseTemplateUpdateSchema
>;

/** Chiave di una sezione standard del documento. */
export type QuoteSectionKey = z.infer<typeof sectionKeySchema>;
export type QuoteSectionConfig = z.infer<typeof sectionConfigSchema>;
export type QuoteTimelineItem = z.infer<typeof timelineItemSchema>;

/** Template di rendering del documento (Quote.templateId). */
export const QUOTE_TEMPLATE_STANDARD_V1 = "qursor-standard-v1";
/**
 * Preventivi nati prima dell'editor: restano sul vecchio PDF pdf-lib. Valore
 * impostato dalla migration `quote_document_v1` sulle righe preesistenti.
 */
export const QUOTE_TEMPLATE_LEGACY = "legacy-pdflib";

export interface QuoteLineData {
  id: string;
  position: number;
  title: string;
  description: string | null;
  /** Sottotitolo e deliverable della fase (solo presentazione). */
  subtitle: string | null;
  deliverable: string | null;
  /** Giornate stimate: mai dentro i totali. */
  effortDays: number | null;
  /** Descrizione rich-text; `description` ne è la proiezione in testo semplice. */
  descriptionHtml: string | null;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountAmount: number;
  lineTotal: number;
}

/** Clausola selezionata su un preventivo (snapshot, vedi QuoteClause). */
export interface QuoteClauseData {
  id: string;
  quoteId: string;
  position: number;
  title: string;
  bodyHtml: string;
  sourceTemplateId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Voce della libreria di clausole riutilizzabili (QuoteClauseTemplate). */
export interface QuoteClauseTemplateData {
  id: string;
  title: string;
  bodyHtml: string;
  position: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/** Versione immutabile di un preventivo (QuoteVersion). */
export interface QuoteVersionData {
  id: string;
  quoteId: string;
  versionNumber: number;
  snapshot: QuoteDocumentSnapshot;
  templateId: string;
  assetManifest: Record<string, unknown>;
  createdById: string | null;
  createdAt: Date;
}

/**
 * Asset referenziati dallo snapshot, per CHIAVE di storage — mai come URL
 * dell'app (scadono col tempo) né come data-URI (un logo in base64 dentro il
 * JSON lo farebbe pesare megabyte, e lo snapshot va letto per intero a ogni
 * rigenerazione). Il MIME viaggia insieme alla chiave perché serve a
 * ricostruire il data-URI in stampa senza andare a chiedere allo storage.
 *
 * Le chiavi contengono il numero di versione (`quoteVersionAssetKey`): sono
 * copie immutabili, non puntatori all'allegato originale, che il cliente può
 * sostituire o cestinare il giorno dopo.
 */
export interface QuoteSnapshotAssets {
  clientLogoKey?: string;
  clientLogoMimeType?: string;
  brandLogoKey?: string;
  brandLogoMimeType?: string;
  /**
   * Logo di brand configurato su un URL ESTERNO: si registra e basta. Il
   * server non scarica mai un URL scelto in impostazioni (SSRF), quindi in
   * stampa il marchio degrada sul nome in testo.
   */
  brandLogoExternalUrl?: string;
  issuerSignatureKey?: string;
  issuerSignatureMimeType?: string;
}

/**
 * Esito della copia degli asset di una versione (`QuoteVersion.assetManifest`).
 *
 * È metadato OPERATIVO, non contenuto: dice se i byte sono davvero finiti
 * sullo storage e quanto pesano. Per questo è l'unico campo della versione che
 * può essere riscritto dopo l'inserimento (vedi quote-version.service.ts) senza
 * intaccare l'immutabilità dello snapshot.
 */
export interface QuoteVersionAssetEntry {
  key: string;
  mimeType: string;
  /** Byte copiati; 0 finché la copia non è avvenuta. */
  size: number;
  copied: boolean;
}

/**
 * `type` e non `interface`: così è assegnabile al `Record<string, unknown>` che
 * il repository passa alla colonna Json, senza cast.
 */
export type QuoteVersionAssetManifest = {
  clientLogo?: QuoteVersionAssetEntry;
  brandLogo?: QuoteVersionAssetEntry;
  issuerSignature?: QuoteVersionAssetEntry;
  /** Copia non tentata di proposito: URL esterno (vedi QuoteSnapshotAssets). */
  brandLogoExternalUrl?: string;
};

/**
 * Forma tipizzata di `QuoteVersion.snapshot`: il documento intero come lo
 * vedrà il renderer, senza dover ricaricare nulla dal DB.
 *
 * Ogni valore è JSON-safe per costruzione — numeri e non `Decimal`, stringhe
 * ISO e non `Date`: lo snapshot deve poter fare round-trip in JSONB e tornare
 * identico anche fra dieci anni, quando il modello Prisma sarà cambiato.
 */
export interface QuoteDocumentSnapshot {
  templateId: string;
  currency: string;
  number: string;
  title: string | null;
  subtitle: string | null;
  subject: string | null;
  introHtml: string | null;
  status: QuoteStatus;
  /** Date in formato ISO 8601 (o null), mai oggetti Date. */
  issueDate: string | null;
  validUntil: string | null;
  /** Totali già calcolati al momento dello snapshot. */
  totals: {
    subtotalAmount: number;
    discountAmount: number;
    taxRate: number;
    taxAmount: number;
    contributoPrevidenzialeRate: number;
    contributoPrevidenzialeAmount: number;
    marcaDaBolloApplied: boolean;
    marcaDaBolloAmount: number;
    totalAmount: number;
  };
  lines: {
    title: string;
    subtitle: string | null;
    deliverable: string | null;
    descriptionHtml: string | null;
    description: string | null;
    effortDays: number | null;
    position: number;
    quantity: number;
    unitPrice: number;
    taxRate: number;
    discountAmount: number;
    lineTotal: number;
  }[];
  clauses: { title: string; bodyHtml: string; position: number }[];
  timelineItems: QuoteTimelineItem[];
  sections: QuoteSectionConfig[];
  /** Intestazione cliente, copiata: l'anagrafica può cambiare, il documento no. */
  client: {
    name: string;
    vatNumber: string | null;
    taxCode: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    postalCode: string | null;
    province: string | null;
    country: string | null;
    logoAttachmentId: string | null;
  };
  /** Brand emittente al momento dello snapshot. */
  brand: {
    name: string;
    logoUrl: string | null;
    website: string | null;
    email: string | null;
    phone: string | null;
  };
  /**
   * Emittente per lo spazio firme. Come `client.logoAttachmentId`, la firma è
   * un PUNTATORE alla sorgente (la copia della versione sta negli `assets`):
   * serve a rifare il piano degli asset in rigenerazione. Assente negli
   * snapshot nati prima dello spazio firme, che restano senza.
   */
  issuer?: {
    userId: string;
    name: string;
    signatureStorageKey: string | null;
    signatureMimeType: string | null;
  };
  /**
   * Font del documento (chiave di `src/lib/quote-doc/fonts.ts`) scelto in
   * Impostazioni al momento dello snapshot. Assente negli snapshot nati prima
   * della scelta del font: quelli restano su Geist.
   */
  fontKey?: string;
  /**
   * Copie degli asset appartenenti a QUESTA versione. Opzionale: uno snapshot
   * senza asset è un documento senza loghi, non un documento rotto.
   */
  assets?: QuoteSnapshotAssets;
}

/** Riga dell'elenco versioni: la versione più lo stato del suo PDF. */
export interface QuoteVersionListItem {
  id: string;
  versionNumber: number;
  templateId: string;
  createdAt: Date;
  createdById: string | null;
  /** `null` se l'autore non è più fra gli utenti attivi. */
  createdByName: string | null;
  /**
   * Falso quando la generazione si è fermata fra le due transazioni: la
   * versione resta, il PDF si rifà con `regenerateVersionPdf`.
   */
  hasPdf: boolean;
  pdfFileName: string | null;
  pdfFileSize: number | null;
}

export interface QuotePdfData {
  id: string;
  version: number;
  fileName: string;
  fileSize: number;
  createdAt: Date;
}

export interface QuoteData {
  id: string;
  clientId: string;
  projectId: string | null;
  issuedByUserId: string;
  createdById: string | null;
  number: string;
  title: string | null;
  status: QuoteStatus;
  issueDate: Date | null;
  validUntil: Date | null;
  currency: string;
  subtotalAmount: number;
  discountAmount: number;
  issuerTaxRegime: string;
  contributoPrevidenzialeRate: number;
  contributoPrevidenzialeAmount: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
  notes: string | null;
  terms: string | null;
  subtitle: string | null;
  subject: string | null;
  introHtml: string | null;
  timelineItems: QuoteTimelineItem[];
  sectionsConfig: QuoteSectionConfig[];
  templateId: string;
  acceptedAt: Date | null;
  rejectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface QuoteWithLines extends QuoteData {
  lines: QuoteLineData[];
  pdfs: QuotePdfData[];
  clauses: QuoteClauseData[];
}

/**
 * Anagrafica cliente ridotta all'intestazione del documento: solo i campi che
 * il renderer stampa davvero (vedi `QuoteDocSourceClient` in
 * src/lib/quote-doc/types.ts).
 */
export interface QuoteDocumentClient {
  id: string;
  name: string;
  /**
   * Logo del cliente già risolto in URL di anteprima, `null` se non c'è o se
   * l'allegato è stato cestinato (vedi `getClientLogo`).
   */
  logoUrl: string | null;
  vatNumber: string | null;
  taxCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  postalCode: string | null;
  province: string | null;
  country: string | null;
}

/**
 * Tutto ciò che serve per renderizzare un preventivo: il documento più i due
 * blocchi che non gli appartengono (anagrafica cliente e brand emittente).
 * Una sola lettura per l'editor e, in Fase 5, per la generazione del PDF.
 */
export interface QuoteDocumentData {
  quote: QuoteWithLines;
  /** `null` se il cliente è stato nel frattempo archiviato. */
  client: QuoteDocumentClient | null;
  brand: { name: string; logoUrl: string | null; website: string | null };
  /** Font del documento scelto in Impostazioni (anteprima dell'editor). */
  fontKey: QuoteDocFontKey;
  /** Emittente per lo spazio firme dell'anteprima (firma servita dalla sua route). */
  issuer: { name: string; signatureUrl: string | null } | null;
}

/** Emittente di un preventivo, per lo spazio firme. */
export interface QuoteIssuer {
  userId: string;
  name: string;
  signatureUrl: string | null;
  signatureStorageKey: string | null;
  signatureMimeType: string | null;
}

export interface QuoteListItem {
  id: string;
  number: string;
  clientId: string;
  title: string | null;
  totalAmount: number;
  validUntil: Date | null;
  status: QuoteStatus;
  currency: string;
}

export interface PaginatedQuotes {
  items: QuoteListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Valori calcolati di testata + righe, pronti per la persistenza. */
export interface ComputedQuote {
  subtotalAmount: number;
  discountAmount: number;
  issuerTaxRegime: string;
  contributoPrevidenzialeRate: number;
  contributoPrevidenzialeAmount: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
  lines: ComputedQuoteLine[];
}

/**
 * Riga pronta per la persistenza. `id` è presente solo quando il chiamante sta
 * aggiornando una riga esistente (diff-sync del repository).
 */
export interface ComputedQuoteLine {
  id?: string;
  position: number;
  title: string;
  description: string | null;
  subtitle?: string | null;
  deliverable?: string | null;
  effortDays?: number | null;
  descriptionHtml?: string | null;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountAmount: number;
  lineTotal: number;
}
