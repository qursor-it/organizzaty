import type { DbClient } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { organizationKeyPrefix, type StorageProvider } from "@/lib/storage";
import { ImportError } from "./import.types";

/**
 * Un'azienda e' vuota se ogni tabella dell'azienda ha zero righe, tranne quelle che nascono con lei:
 * impostazioni (1), abbonamento (1), il solo membro proprietario, registro attivita' e notifiche
 * (qualsiasi), lavori di importazione ed esportazione (qualsiasi). Nessun invito, di nessuno stato.
 */

/** Modelli che nascono con l'azienda, con la regola che li rende ammessi. */
export const BIRTH_MODELS: Readonly<Record<string, number | "any">> = {
  OrganizationSettings: 1,
  Subscription: 1,
  Membership: 1,
  AuditLog: "any",
  Notification: "any",
  ImportJob: "any",
  ExportJob: "any",
};

/**
 * Tabelle controllate (zero righe). Elenco esplicito: import.empty.integration.test.ts lo confronta con
 * ORGANIZATION_MODELS, cosi' un modello nuovo costringe a decidere se nasce con l'azienda o va controllato.
 */
export const CHECKED_MODELS: readonly string[] = [
  "Activity", "ApiToken", "Attachment", "CalendarEvent", "CalendarEventParticipant",
  "CallProposal", "CallProposalSlot", "CallProposalVote", "Candidate", "Client", "ClientContact", "CollabDoc",
  "Comment", "Communication", "EmailAccount", "Expense", "ExpenseCategory", "FileFolder", "FileShare",
  "FileShareSubmission", "FixedCost", "Interview", "InterviewRating", "Invitation", "Invoice", "InvoiceLine",
  "KanbanColumn", "KanbanWorkspace", "Lead", "MoneyAccount", "MoneyMovement", "Note", "NoteFolder", "NoteTask",
  "Payment", "PersonalClient", "PersonalInvoice", "PersonalTaxPayment", "Project", "Quote", "QuoteClause",
  "QuoteClauseTemplate", "QuoteLine", "QuotePdf", "QuoteVersion", "RecurringIncome", "Subtask", "SupportAccessGrant",
  "Tag", "TagAssignment", "Task", "TaskTimeEntry", "TimelineEvent", "UserModuleAccess",
];

const lowerFirst = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);

type Countable = { count: (args?: unknown) => Promise<number> };

function notEmpty(where: string): ImportError {
  return new ImportError("organization-not-empty", `L'azienda non e' vuota (${where})`);
}

/**
 * Lancia `ImportError("organization-not-empty")` con il nome della prima tabella non vuota (o "storage").
 * Gira con hub_app e il contesto dell'azienda: senza contesto fallisce chiuso.
 */
export async function assertOrganizationEmpty(
  db: DbClient,
  organizationId: string,
  storage: StorageProvider,
): Promise<void> {
  const contextId = await currentOrganizationId();
  if (contextId !== organizationId) throw new Error("Contesto azienda diverso dall'azienda da controllare");

  const delegates = db as unknown as Record<string, Countable>;
  for (const model of CHECKED_MODELS) {
    if ((await delegates[lowerFirst(model)].count()) > 0) throw notEmpty(model);
  }
  for (const [model, allowed] of Object.entries(BIRTH_MODELS)) {
    if (allowed === "any") continue;
    if ((await delegates[lowerFirst(model)].count()) > allowed) throw notEmpty(model);
  }

  const prefix = organizationKeyPrefix(organizationId);
  const importsPrefix = `${prefix}imports/`;
  for await (const key of storage.listKeys(prefix)) {
    if (!key.startsWith(importsPrefix)) throw notEmpty("storage");
  }
}
