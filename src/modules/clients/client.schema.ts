import { z } from "zod";
import { ClientStatus, ClientType } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const optEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().email().optional(),
);
// z.coerce.boolean() tratterebbe la stringa "false" come true (qualsiasi
// stringa non vuota è truthy in JS): normalizziamo esplicitamente i valori
// che arrivano da form/checkbox prima della coercizione.
const boolFromForm = z.preprocess(
  (v) => v === true || v === "true" || v === "on",
  z.boolean(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);
// Solo URL http/https: previene XSS via javascript:/data:/vbscript: memorizzati
// e poi usati verbatim come href (vedi src/app/dashboard/clienti/[id]/page.tsx).
const optWebsite = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .trim()
    .max(2000)
    .url("URL non valido")
    .refine((u) => /^https?:\/\//i.test(u), {
      message: "Deve iniziare con http:// o https://",
    })
    .optional(),
);

export const createClientSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(200),
  type: z.nativeEnum(ClientType).default(ClientType.company),
  status: z.nativeEnum(ClientStatus).default(ClientStatus.active),
  primaryEmail: optEmail,
  phone: optStr,
  website: optWebsite,
  vatNumber: optStr,
  taxCode: optStr,
  addressLine1: optStr,
  addressLine2: optStr,
  city: optStr,
  postalCode: optStr,
  province: optStr,
  country: optStr,
  notes: optStr,
});

export const updateClientSchema = createClientSchema.partial().extend({
  // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
  // ConflictError se il cliente è stato modificato nel frattempo da altri.
  expectedUpdatedAt: optDate,
});

export const changeClientStatusSchema = z.object({
  status: z.nativeEnum(ClientStatus),
});

/**
 * Tipi MIME ammessi per il LOGO di un cliente: raster più SVG.
 *
 * Sottoinsieme stretto di `ALLOWED_MIME_TYPES` (attachment.schema.ts), che
 * resta la whitelist globale degli upload e NON va toccata: qui si restringe
 * solo ciò che può diventare logo. L'SVG è un documento XML (script,
 * `foreignObject`, riferimenti esterni) e finisce in un `<img>`
 * dell'intestazione del preventivo e poi nel PDF: è ammesso perché la pipeline
 * allegati lo sanifica al caricamento (`sanitizeSvg`) e salva solo i byte puliti.
 *
 * `readonly string[]` e non una tupla: serve sia per `.includes()` sul MIME
 * arrivato dal DB sia per comporre l'attributo `accept` dell'input file.
 */
export const CLIENT_LOGO_MIME_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
];

/**
 * Tetto DEDICATO al file che diventa logo di un cliente, molto più basso del
 * limite generale degli allegati (`MAX_UPLOAD_BYTES`, 50MB di default).
 *
 * Non è una regola estetica ma il vincolo della catena di stampa: il logo entra
 * nel documento come data-URI (`toDataUri` in quote-version.assets.ts), quindi
 * in base64 cresce di 4/3, e il sidecar PDF rifiuta con 413 i body oltre i 10MB
 * (`MAX_BODY_BYTES` in services/pdf/index.ts). 5MB di file diventano ~6,7MB di
 * data-URI: restano ~3MB per i font incorporati (~250KB), il logo
 * dell'emittente e l'HTML del documento.
 *
 * Senza questo tetto un logo da 20MB passava la pipeline allegati e faceva
 * nascere versioni PRIVE di PDF — e la rigenerazione, che ricostruisce lo
 * stesso documento, falliva allo stesso modo: una versione irrecuperabile.
 */
export const MAX_CLIENT_LOGO_BYTES = 5 * 1024 * 1024;

/** `attachmentId` null azzera il logo (la riga Attachment resta al suo posto). */
export const setClientLogoSchema = z.object({
  attachmentId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().min(1).nullable(),
  ),
});

export const listClientsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(ClientStatus).optional(),
  search: optStr,
  sort: z.enum(["name"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});

const optionalId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional(),
);

const contactBaseSchema = z.object({
  clientId: optionalId,
  leadId: optionalId,
  firstName: z.string().trim().min(1, "Nome richiesto").max(120),
  lastName: optStr,
  role: optStr,
  email: optEmail,
  phone: optStr,
  isPrimary: boolFromForm.default(false),
  notes: optStr,
});

// Esattamente uno tra clientId e leadId: il contatto appartiene o a un
// cliente o a un lead, mai a entrambi (i lead contatti migrano al cliente
// alla conversione, vedi lead.service.ts).
export const createContactSchema = contactBaseSchema.refine(
  (d) => !!d.clientId !== !!d.leadId,
  { message: "Serve un cliente o un lead (non entrambi)", path: ["clientId"] },
);

export const updateContactSchema = contactBaseSchema
  .omit({ clientId: true, leadId: true })
  .partial();
