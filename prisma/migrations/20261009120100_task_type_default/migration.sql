-- TASK-100: "task" è il tipo di default. I task senza tipo (la maggior parte,
-- creati prima della classificazione) diventano "task", così filtri e card non
-- distinguono più tra "vecchio" e "nuovo". Gira come proprietario superuser
-- (docs/DEPLOYMENT.md), quindi la RLS di "Task" non filtra l'UPDATE.
ALTER TABLE "Task" ALTER COLUMN "type" SET DEFAULT 'task';

UPDATE "Task" SET "type" = 'task' WHERE "type" IS NULL;
