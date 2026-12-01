-- Row Level Security (fase B1): una policy per ogni tabella con organizationId.
-- File prodotto da scripts/db/generate-rls-migration.ts: per un modello nuovo si
-- rigenera con `pnpm db:rls-migration --out <file>` e il file va in una nuova
-- migration. Il test rls-completeness.integration.test.ts lo pretende.
-- Le policy filtrano su hub_current_organization_id() (app.organization_id della
-- sessione, NULL senza contesto: zero righe, fail chiuso). Il superuser e i ruoli
-- BYPASSRLS (hub_platform) ignorano le policy; FORCE le applica anche al
-- proprietario della tabella, se non e' superuser.

ALTER TABLE "Attachment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Attachment" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Attachment"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "FileFolder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FileFolder" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "FileFolder"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "FileShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FileShare" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "FileShare"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "FileShareSubmission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FileShareSubmission" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "FileShareSubmission"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Lead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Lead" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Lead"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "ApiToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApiToken" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "ApiToken"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "TimelineEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TimelineEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "TimelineEvent"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Note" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Note" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Note"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "NoteTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NoteTask" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "NoteTask"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "NoteFolder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NoteFolder" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "NoteFolder"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "CalendarEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CalendarEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CalendarEvent"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "CalendarEventParticipant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CalendarEventParticipant" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CalendarEventParticipant"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "CallProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CallProposal" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CallProposal"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "CallProposalSlot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CallProposalSlot" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CallProposalSlot"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "CallProposalVote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CallProposalVote" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CallProposalVote"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "FixedCost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FixedCost" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "FixedCost"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "RecurringIncome" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RecurringIncome" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "RecurringIncome"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "ExpenseCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "ExpenseCategory"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Expense"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payment" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Payment"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "MoneyAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MoneyAccount" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "MoneyAccount"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "MoneyMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MoneyMovement" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "MoneyMovement"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Invoice"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "InvoiceLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceLine" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "InvoiceLine"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Quote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Quote" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Quote"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "QuoteLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QuoteLine" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "QuoteLine"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "QuoteClause" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QuoteClause" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "QuoteClause"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "QuoteClauseTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QuoteClauseTemplate" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "QuoteClauseTemplate"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "QuoteVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QuoteVersion" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "QuoteVersion"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "QuotePdf" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QuotePdf" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "QuotePdf"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "KanbanWorkspace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KanbanWorkspace" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "KanbanWorkspace"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "KanbanColumn" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KanbanColumn" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "KanbanColumn"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Task" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Task"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Comment" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Comment"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "TaskTimeEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskTimeEntry" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "TaskTimeEntry"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Subtask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subtask" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Subtask"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Communication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Communication" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Communication"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "EmailAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EmailAccount" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "EmailAccount"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Project" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Project" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Project"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Client" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Client" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Client"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Tag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tag" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Tag"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "TagAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TagAssignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "TagAssignment"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "ClientContact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientContact" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "ClientContact"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "OrganizationSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationSettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "OrganizationSettings"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Membership"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "PersonalClient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PersonalClient" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "PersonalClient"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "PersonalInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PersonalInvoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "PersonalInvoice"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "PersonalTaxPayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PersonalTaxPayment" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "PersonalTaxPayment"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "AuditLog"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "UserModuleAccess" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserModuleAccess" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "UserModuleAccess"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Notification"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "AgentConversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentConversation" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "AgentConversation"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
