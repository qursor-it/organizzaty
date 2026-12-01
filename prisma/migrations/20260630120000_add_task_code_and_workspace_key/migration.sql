-- AlterTable KanbanWorkspace: add key prefix and task counter
ALTER TABLE "KanbanWorkspace" ADD COLUMN "key" TEXT;
ALTER TABLE "KanbanWorkspace" ADD COLUMN "taskCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable Task: add unique code column
ALTER TABLE "Task" ADD COLUMN "code" TEXT;

-- CreateIndex: unique constraint on Task.code
CREATE UNIQUE INDEX "Task_code_key" ON "Task"("code");
