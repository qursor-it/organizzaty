-- DropIndex
DROP INDEX "Note_folderId_idx";

-- CreateIndex
CREATE INDEX "Expense_expenseDate_idx" ON "Expense"("expenseDate");

-- CreateIndex
CREATE INDEX "Note_folderId_sortOrder_idx" ON "Note"("folderId", "sortOrder");

-- CreateIndex
CREATE INDEX "Payment_paymentDate_idx" ON "Payment"("paymentDate");

-- CreateIndex
CREATE INDEX "Project_createdAt_idx" ON "Project"("createdAt");

-- CreateIndex
CREATE INDEX "Quote_createdAt_idx" ON "Quote"("createdAt");

-- CreateIndex
CREATE INDEX "Task_statusChangedAt_idx" ON "Task"("statusChangedAt");

-- CreateIndex
CREATE INDEX "Task_workspaceId_archivedAt_sortOrder_idx" ON "Task"("workspaceId", "archivedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "Task_plannerOrder_idx" ON "Task"("plannerOrder");
