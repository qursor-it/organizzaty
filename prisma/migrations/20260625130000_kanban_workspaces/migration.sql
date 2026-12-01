-- Workspace kanban: nuova tabella per raggruppare i task in collezioni nominate.
CREATE TABLE "KanbanWorkspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KanbanWorkspace_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "KanbanWorkspace_createdById_idx" ON "KanbanWorkspace"("createdById");
CREATE INDEX "KanbanWorkspace_isPrivate_deletedAt_idx" ON "KanbanWorkspace"("isPrivate", "deletedAt");

-- Task: aggiungere workspaceId (null = task non assegnato a nessun workspace).
ALTER TABLE "Task" ADD COLUMN "workspaceId" TEXT;
CREATE INDEX "Task_workspaceId_idx" ON "Task"("workspaceId");
