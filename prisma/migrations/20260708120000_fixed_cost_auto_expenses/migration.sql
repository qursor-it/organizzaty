ALTER TABLE "FixedCost"
  ADD COLUMN "autoCreateExpense" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "lastGeneratedExpenseDate" TIMESTAMP(3);

ALTER TABLE "Expense"
  ADD COLUMN "fixedCostId" TEXT;

ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_fixedCostId_fkey"
  FOREIGN KEY ("fixedCostId") REFERENCES "FixedCost"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "FixedCost_autoCreateExpense_isActive_idx"
  ON "FixedCost"("autoCreateExpense", "isActive");

CREATE INDEX "Expense_fixedCostId_idx"
  ON "Expense"("fixedCostId");

CREATE UNIQUE INDEX "Expense_fixedCostId_expenseDate_key"
  ON "Expense"("fixedCostId", "expenseDate");
