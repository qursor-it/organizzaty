/**
 * I modelli dell'azienda: l'estensione di db.ts filtra solo questi. Un
 * modello nuovo con organizationId va aggiunto qui: lo pretende
 * organization-models.test.ts, che confronta l'elenco con lo schema.
 */
export const ORGANIZATION_MODELS: ReadonlySet<string> = new Set([
  "Activity", "ApiToken", "Attachment", "AuditLog", "CalendarEvent", "CalendarEventParticipant",
  "CallProposal", "CallProposalSlot", "CallProposalVote", "Candidate", "Client", "ClientContact", "CollabDoc", "Comment", "Communication",
  "EmailAccount", "Expense", "ExpenseCategory", "ExportJob", "FileFolder", "FileShare", "FileShareSubmission", "FixedCost",
  "ImportJob", "Interview", "InterviewRating", "Invitation", "Invoice", "InvoiceLine", "KanbanColumn", "KanbanWorkspace", "Lead", "Membership", "MoneyAccount",
  "MoneyMovement", "Note", "NoteFolder", "NoteTask", "Notification", "OrganizationSettings", "Payment",
  "PersonalClient", "PersonalInvoice", "PersonalTaxPayment", "Project", "Quote", "QuoteClause",
  "QuoteClauseTemplate", "QuoteLine", "QuotePdf", "QuoteVersion", "RecurringIncome", "Subscription", "Subtask", "SupportAccessGrant", "Tag",
  "TagAssignment", "Task", "TaskTimeEntry", "TimelineEvent", "UserModuleAccess",
]);
