import { SECRET_COLUMNS } from "@/modules/exports/export.rewrite";
import { EXCLUDED_FROM_IMPORT } from "./import.rewrite";

/**
 * Segreti dell'archivio che il cloud non puo' usare (C3, task 7c). L'archivio del desktop puo' portare
 * segreti cifrati con le chiavi del DESKTOP: nel cloud non si decifrano. Per ogni colonna di
 * `SECRET_COLUMNS` di una tabella toccata dall'importazione c'e' una decisione esplicita con il motivo;
 * un test fallisce se ne manca una (una colonna segreta nuova non passa senza una scelta).
 *
 * Le azioni `blank` si applicano in `copyOrganizationRows`, subito dopo `rewriteRow` e prima
 * dell'INSERT: il segreto non tocca mai il database di destinazione, e non serve un UPDATE a parte
 * (niente finestra in cui la riga esiste col segreto del desktop, niente scansione in piu').
 */
export type ImportSecretAction =
  /** Svuotata (colonna NOT NULL); `also` imposta altre colonne della stessa riga. */
  | { kind: "blank"; also?: Record<string, unknown>; warning?: string; reason: string }
  /** Portata com'e': e' un hash portabile. */
  | { kind: "keep"; reason: string }
  /** Rigenerata da `rewriteRow` (colonna in TOKEN_COLUMNS). */
  | { kind: "regenerate"; reason: string }
  /** Non viene dall'archivio: tabella gestita a parte (fusa o creata con la mappa utenti). */
  | { kind: "excluded"; reason: string };

export const IMPORT_SECRET_ACTIONS: Readonly<Record<string, ImportSecretAction>> = {
  "EmailAccount.encryptedPassword": {
    kind: "blank",
    also: { syncEnabled: false },
    warning: "casella email da ricollegare",
    reason: "password cifrata con la chiave del desktop: nel cloud non si decifra, la casella va ricollegata e la sincronizzazione resta spenta finche' non lo si fa",
  },
  "FileShare.passwordHash": {
    kind: "keep",
    reason: "hash bcrypt, portabile: toglierlo renderebbe pubblico un link protetto da password",
  },
  "FileShare.publicToken": { kind: "regenerate", reason: "token del link: rigenerato da rewriteRow, il vecchio link non funziona nel cloud" },
  "CallProposal.publicToken": { kind: "regenerate", reason: "token del link: rigenerato da rewriteRow, il vecchio link non funziona nel cloud" },
  "OrganizationSettings.discordWebhookUrl": { kind: "excluded", reason: "saltata dalla fusione delle impostazioni (SETTINGS_SKIP)" },
  "User.passwordHash": { kind: "excluded", reason: "gli utenti importati nascono inattivi e senza password (import.users)" },
};

/** Tabelle di `SECRET_COLUMNS` che l'importazione tocca: le copiate piu' quelle gestite a parte. */
const HANDLED_APART = new Set(["OrganizationSettings", "User"]);
const touched = (table: string) => !(table in EXCLUDED_FROM_IMPORT) || HANDLED_APART.has(table);

/** Voci di `SECRET_COLUMNS` per tabelle importate che non hanno una decisione. */
export function undecidedImportSecrets(): string[] {
  return SECRET_COLUMNS.filter((s) => touched(s.table))
    .map((s) => `${s.table}.${s.column}`)
    .filter((k) => !(k in IMPORT_SECRET_ACTIONS));
}

/** Applica le decisioni `blank` alla riga gia' riscritta. Ritorna true se ne ha toccata una. */
export function applyImportSecrets(table: string, row: Record<string, unknown>): boolean {
  let touchedRow = false;
  for (const s of SECRET_COLUMNS) {
    if (s.table !== table || !(s.column in row)) continue;
    const action = IMPORT_SECRET_ACTIONS[`${s.table}.${s.column}`];
    if (action?.kind !== "blank") continue;
    row[s.column] = "";
    for (const [k, v] of Object.entries(action.also ?? {})) if (k in row) row[k] = v;
    touchedRow = true;
  }
  return touchedRow;
}

/** Avvisi delle decisioni `blank` della tabella. */
export function importSecretWarnings(table: string): string[] {
  return SECRET_COLUMNS.filter((s) => s.table === table).flatMap((s) => {
    const a = IMPORT_SECRET_ACTIONS[`${s.table}.${s.column}`];
    return a?.kind === "blank" && a.warning ? [a.warning] : [];
  });
}
