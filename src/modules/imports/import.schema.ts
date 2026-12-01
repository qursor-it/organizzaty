import { z } from "zod";
import type { ImportErrorCode } from "./import.types";

/** Testo italiano mostrato all'utente per ogni esito di rifiuto: niente dettagli interni. */
export const IMPORT_ERROR_MESSAGES: Record<ImportErrorCode, string> = {
  "organization-not-empty": "L'azienda contiene già dei dati: l'importazione richiede un'azienda vuota.",
  "archive-too-large": "L'archivio supera la dimensione massima consentita.",
  "import-active": "C'è già un'importazione in corso per questa azienda.",
  "cleanup-pending": "La pulizia di un'importazione precedente non è ancora finita: riprova tra qualche minuto.",
  "size-mismatch": "Il file caricato non corrisponde alla dimensione dichiarata. Riprova il caricamento.",
  "organization-locked": "L'azienda è bloccata e non può ricevere importazioni.",
  "not-an-archive": "Il file non è un archivio di esportazione di Organizzaty.",
  "format-unsupported": "Il formato dell'archivio non è supportato.",
  "edition-unsupported": "L'archivio proviene da un'edizione che non si può importare.",
  "newer-version": "L'archivio è stato creato da una versione di Organizzaty più recente di questa.",
  "older-than-multi-org": "L'archivio è stato creato da una versione troppo vecchia: aggiornalo prima nell'app di origine.",
  corrupt: "L'archivio è danneggiato o non è valido.",
  "not-enough-space": "Sul server non c'è abbastanza spazio libero per leggere l'archivio. Riprova più tardi.",
  "import-unavailable": "Importazione non disponibile al momento: riprova più tardi.",
  "archive-exceeds-tier": "I dati dell'archivio occupano più spazio di quello previsto dal piano dell'azienda.",
  "ids-already-present": "Alcuni dati dell'archivio sono già presenti nel cloud: l'importazione non può proseguire.",
  interrupted: "L'importazione è stata interrotta (riavvio del server): riprova.",
  "file-missing": "Alcuni file nominati dall'archivio non sono presenti al suo interno.",
};

export const startImportSchema = z.object({
  size: z.number().int().positive(),
  // Serve solo a validare l'input: non si salva e non va mai nell'audit.
  fileName: z.string().min(1).max(255),
});

export const completeImportSchema = z.object({
  parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1).max(200) })).min(1),
});
