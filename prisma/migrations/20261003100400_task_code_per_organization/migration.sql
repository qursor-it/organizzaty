-- A1, passo 5: la serie "TASK-n" dei task senza prefisso diventa un
-- contatore dell'azienda, e il codice è unico dentro l'azienda. Nessun codice
-- esistente cambia. Piano: docs/superpowers/plans/2026-10-02-multi-azienda-a1.md

ALTER TABLE "OrganizationSettings" ADD COLUMN "taskCodeNextSequence" INTEGER NOT NULL DEFAULT 1;

-- Riparte dopo il TASK-n più alto dell'azienda, anche di un task cancellato.
UPDATE "OrganizationSettings" s
SET "taskCodeNextSequence" = coalesce((
  SELECT max(substring(t."code" from '^TASK-([0-9]+)$')::int)
  FROM "Task" t
  WHERE t."organizationId" = s."organizationId"
), 0) + 1;

ALTER TABLE "Task" ALTER COLUMN "code" DROP DEFAULT;
DROP SEQUENCE "task_code_seq";

DROP INDEX "Task_code_key";
CREATE UNIQUE INDEX "Task_organizationId_code_key" ON "Task"("organizationId", "code");
