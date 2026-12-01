-- Colonne kanban personalizzabili per-workspace.

-- CreateTable
CREATE TABLE "KanbanColumn" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "status" "TaskStatus" NOT NULL DEFAULT 'in_progress',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "KanbanColumn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KanbanColumn_workspaceId_deletedAt_idx" ON "KanbanColumn"("workspaceId", "deletedAt");

-- AlterTable: colonna + ordinamento manuale sul task
ALTER TABLE "Task" ADD COLUMN "columnId" TEXT;
ALTER TABLE "Task" ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Task_columnId_idx" ON "Task"("columnId");

-- Semina le 5 colonne di default per ogni workspace esistente (nomi = etichette
-- attuali degli stati; "Fatto" resta la colonna di completamento via status=done).
INSERT INTO "KanbanColumn" ("id", "workspaceId", "name", "sortOrder", "status", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    w."id",
    d.name,
    d.ord,
    d.status::"TaskStatus",
    now(),
    now()
FROM "KanbanWorkspace" w
CROSS JOIN (VALUES
    ('Da fare', 0, 'todo'),
    ('In corso', 1, 'in_progress'),
    ('Bloccato', 2, 'blocked'),
    ('In revisione', 3, 'review'),
    ('Fatto', 4, 'done')
) AS d(name, ord, status);

-- Mappa ogni task alla colonna del suo workspace corrispondente allo stato
-- attuale (i task cancelled/archived o senza workspace restano senza colonna).
UPDATE "Task" t
SET "columnId" = c."id"
FROM "KanbanColumn" c
WHERE t."workspaceId" IS NOT NULL
  AND c."workspaceId" = t."workspaceId"
  AND c."status" = t."status";

-- Ordinamento manuale iniziale: progressivo per colonna, per data di creazione.
WITH ordered AS (
    SELECT "id", (row_number() OVER (PARTITION BY "columnId" ORDER BY "createdAt", "id") - 1) AS rn
    FROM "Task"
    WHERE "columnId" IS NOT NULL
)
UPDATE "Task" t
SET "sortOrder" = o.rn
FROM ordered o
WHERE o."id" = t."id";
