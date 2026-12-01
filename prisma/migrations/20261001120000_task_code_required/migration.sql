-- Ogni task ha sempre un codice: chi non lo riceve da un workspace con
-- prefisso prende "TASK-n" da una sequence globale (default di colonna).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "KanbanWorkspace" WHERE "key" = 'TASK') THEN
    RAISE EXCEPTION 'Esiste un workspace con prefisso TASK, riservato ai codici di riserva: rinominarlo prima della migration';
  END IF;
END $$;

CREATE SEQUENCE "task_code_seq";

-- Backfill: anche i task eliminati, il vincolo @unique su code è globale.
UPDATE "Task" SET "code" = 'TASK-' || nextval('task_code_seq') WHERE "code" IS NULL;

ALTER TABLE "Task" ALTER COLUMN "code" SET DEFAULT ('TASK-'::text || nextval('task_code_seq'::regclass));
ALTER TABLE "Task" ALTER COLUMN "code" SET NOT NULL;
