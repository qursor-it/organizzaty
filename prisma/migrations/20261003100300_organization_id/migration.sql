-- A1, passo 4: organizationId su ogni modello dell'azienda (50), con FK e
-- indice; i vincoli unici di dominio valgono dentro l'azienda. Le righe di
-- oggi prendono l'azienda di default dal default della colonna. Piano:
-- docs/superpowers/plans/2026-10-02-multi-azienda-a1.md

-- DropIndex
DROP INDEX "Communication_externalId_key";

-- DropIndex
DROP INDEX "EmailAccount_userId_emailAddress_key";

-- DropIndex
DROP INDEX "Invoice_issuedByUserId_number_key";

-- DropIndex
DROP INDEX "Note_externalId_key";

-- DropIndex
DROP INDEX "PersonalInvoice_userId_number_key";

-- DropIndex
DROP INDEX "Quote_number_key";

-- DropIndex
DROP INDEX "Tag_name_key";

-- DropIndex
DROP INDEX "Task_externalId_key";

-- AlterTable
ALTER TABLE "AgentConversation" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "ApiToken" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "CalendarEventParticipant" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "CallProposal" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "CallProposalSlot" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "CallProposalVote" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Client" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "ClientContact" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Comment" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Communication" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "FileFolder" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "FileShare" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "FileShareSubmission" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "FixedCost" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "KanbanColumn" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "KanbanWorkspace" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "MoneyAccount" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "MoneyMovement" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Note" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "NoteFolder" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "NoteTask" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "PersonalClient" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "PersonalInvoice" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "PersonalTaxPayment" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "QuoteClause" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "QuoteClauseTemplate" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "QuotePdf" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "QuoteVersion" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "RecurringIncome" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Subtask" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Tag" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "TagAssignment" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "TaskTimeEntry" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "TimelineEvent" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- AlterTable
ALTER TABLE "UserModuleAccess" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();

-- CreateIndex
CREATE INDEX "AgentConversation_organizationId_idx" ON "AgentConversation"("organizationId");

-- CreateIndex
CREATE INDEX "ApiToken_organizationId_idx" ON "ApiToken"("organizationId");

-- CreateIndex
CREATE INDEX "Attachment_organizationId_idx" ON "Attachment"("organizationId");

-- CreateIndex
CREATE INDEX "AuditLog_organizationId_idx" ON "AuditLog"("organizationId");

-- CreateIndex
CREATE INDEX "CalendarEvent_organizationId_idx" ON "CalendarEvent"("organizationId");

-- CreateIndex
CREATE INDEX "CalendarEventParticipant_organizationId_idx" ON "CalendarEventParticipant"("organizationId");

-- CreateIndex
CREATE INDEX "CallProposal_organizationId_idx" ON "CallProposal"("organizationId");

-- CreateIndex
CREATE INDEX "CallProposalSlot_organizationId_idx" ON "CallProposalSlot"("organizationId");

-- CreateIndex
CREATE INDEX "CallProposalVote_organizationId_idx" ON "CallProposalVote"("organizationId");

-- CreateIndex
CREATE INDEX "Client_organizationId_idx" ON "Client"("organizationId");

-- CreateIndex
CREATE INDEX "ClientContact_organizationId_idx" ON "ClientContact"("organizationId");

-- CreateIndex
CREATE INDEX "Comment_organizationId_idx" ON "Comment"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Communication_organizationId_externalId_key" ON "Communication"("organizationId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailAccount_organizationId_userId_emailAddress_key" ON "EmailAccount"("organizationId", "userId", "emailAddress");

-- CreateIndex
CREATE INDEX "Expense_organizationId_idx" ON "Expense"("organizationId");

-- CreateIndex
CREATE INDEX "ExpenseCategory_organizationId_idx" ON "ExpenseCategory"("organizationId");

-- CreateIndex
CREATE INDEX "FileFolder_organizationId_idx" ON "FileFolder"("organizationId");

-- CreateIndex
CREATE INDEX "FileShare_organizationId_idx" ON "FileShare"("organizationId");

-- CreateIndex
CREATE INDEX "FileShareSubmission_organizationId_idx" ON "FileShareSubmission"("organizationId");

-- CreateIndex
CREATE INDEX "FixedCost_organizationId_idx" ON "FixedCost"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_organizationId_issuedByUserId_number_key" ON "Invoice"("organizationId", "issuedByUserId", "number");

-- CreateIndex
CREATE INDEX "InvoiceLine_organizationId_idx" ON "InvoiceLine"("organizationId");

-- CreateIndex
CREATE INDEX "KanbanColumn_organizationId_idx" ON "KanbanColumn"("organizationId");

-- CreateIndex
CREATE INDEX "KanbanWorkspace_organizationId_idx" ON "KanbanWorkspace"("organizationId");

-- CreateIndex
CREATE INDEX "Lead_organizationId_idx" ON "Lead"("organizationId");

-- CreateIndex
CREATE INDEX "MoneyAccount_organizationId_idx" ON "MoneyAccount"("organizationId");

-- CreateIndex
CREATE INDEX "MoneyMovement_organizationId_idx" ON "MoneyMovement"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Note_organizationId_externalId_key" ON "Note"("organizationId", "externalId");

-- CreateIndex
CREATE INDEX "NoteFolder_organizationId_idx" ON "NoteFolder"("organizationId");

-- CreateIndex
CREATE INDEX "NoteTask_organizationId_idx" ON "NoteTask"("organizationId");

-- CreateIndex
CREATE INDEX "Notification_organizationId_idx" ON "Notification"("organizationId");

-- CreateIndex
CREATE INDEX "Payment_organizationId_idx" ON "Payment"("organizationId");

-- CreateIndex
CREATE INDEX "PersonalClient_organizationId_idx" ON "PersonalClient"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonalInvoice_organizationId_userId_number_key" ON "PersonalInvoice"("organizationId", "userId", "number");

-- CreateIndex
CREATE INDEX "PersonalTaxPayment_organizationId_idx" ON "PersonalTaxPayment"("organizationId");

-- CreateIndex
CREATE INDEX "Project_organizationId_idx" ON "Project"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_organizationId_number_key" ON "Quote"("organizationId", "number");

-- CreateIndex
CREATE INDEX "QuoteClause_organizationId_idx" ON "QuoteClause"("organizationId");

-- CreateIndex
CREATE INDEX "QuoteClauseTemplate_organizationId_idx" ON "QuoteClauseTemplate"("organizationId");

-- CreateIndex
CREATE INDEX "QuoteLine_organizationId_idx" ON "QuoteLine"("organizationId");

-- CreateIndex
CREATE INDEX "QuotePdf_organizationId_idx" ON "QuotePdf"("organizationId");

-- CreateIndex
CREATE INDEX "QuoteVersion_organizationId_idx" ON "QuoteVersion"("organizationId");

-- CreateIndex
CREATE INDEX "RecurringIncome_organizationId_idx" ON "RecurringIncome"("organizationId");

-- CreateIndex
CREATE INDEX "Subtask_organizationId_idx" ON "Subtask"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_organizationId_name_key" ON "Tag"("organizationId", "name");

-- CreateIndex
CREATE INDEX "TagAssignment_organizationId_idx" ON "TagAssignment"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Task_organizationId_externalId_key" ON "Task"("organizationId", "externalId");

-- CreateIndex
CREATE INDEX "TaskTimeEntry_organizationId_idx" ON "TaskTimeEntry"("organizationId");

-- CreateIndex
CREATE INDEX "TimelineEvent_organizationId_idx" ON "TimelineEvent"("organizationId");

-- CreateIndex
CREATE INDEX "UserModuleAccess_organizationId_idx" ON "UserModuleAccess"("organizationId");

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileFolder" ADD CONSTRAINT "FileFolder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileShare" ADD CONSTRAINT "FileShare_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileShareSubmission" ADD CONSTRAINT "FileShareSubmission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimelineEvent" ADD CONSTRAINT "TimelineEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoteTask" ADD CONSTRAINT "NoteTask_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoteFolder" ADD CONSTRAINT "NoteFolder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEventParticipant" ADD CONSTRAINT "CalendarEventParticipant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallProposal" ADD CONSTRAINT "CallProposal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallProposalSlot" ADD CONSTRAINT "CallProposalSlot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallProposalVote" ADD CONSTRAINT "CallProposalVote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedCost" ADD CONSTRAINT "FixedCost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringIncome" ADD CONSTRAINT "RecurringIncome_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseCategory" ADD CONSTRAINT "ExpenseCategory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyAccount" ADD CONSTRAINT "MoneyAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyMovement" ADD CONSTRAINT "MoneyMovement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteClause" ADD CONSTRAINT "QuoteClause_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteClauseTemplate" ADD CONSTRAINT "QuoteClauseTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotePdf" ADD CONSTRAINT "QuotePdf_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KanbanWorkspace" ADD CONSTRAINT "KanbanWorkspace_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KanbanColumn" ADD CONSTRAINT "KanbanColumn_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTimeEntry" ADD CONSTRAINT "TaskTimeEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subtask" ADD CONSTRAINT "Subtask_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Communication" ADD CONSTRAINT "Communication_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TagAssignment" ADD CONSTRAINT "TagAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientContact" ADD CONSTRAINT "ClientContact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalClient" ADD CONSTRAINT "PersonalClient_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalInvoice" ADD CONSTRAINT "PersonalInvoice_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTaxPayment" ADD CONSTRAINT "PersonalTaxPayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserModuleAccess" ADD CONSTRAINT "UserModuleAccess_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

