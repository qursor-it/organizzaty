-- CollabDoc.organizationId diventa NOT NULL (fase C2): una riga senza azienda
-- sopravviverebbe alla cancellazione dell'azienda.
-- Prima si assegnano le righe ancora nulle con la stessa regola esatta di
-- 20261007100000_collabdoc_organization, poi si cancellano quelle che restano
-- nulle (lo stato Yjs e' derivato: la colonna di origine e' autoritativa e il
-- collab lo ricostruisce se la riga manca), infine NOT NULL.

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Note" t
WHERE d."organizationId" IS NULL AND d.name = 'note:' || t.id;

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Note" t
WHERE d."organizationId" IS NULL AND d.name = 'canvas:' || t.id;

-- Scostamento voluto da 20261007100000: il foglio ('sheet:<id>', registry.ts) vive su Note.
UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Note" t
WHERE d."organizationId" IS NULL AND d.name = 'sheet:' || t.id;

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Task" t
WHERE d."organizationId" IS NULL AND d.name = 'task:' || t.id || ':description';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Project" t
WHERE d."organizationId" IS NULL AND d.name = 'project:' || t.id || ':description';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Client" t
WHERE d."organizationId" IS NULL AND d.name = 'client:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Lead" t
WHERE d."organizationId" IS NULL AND d.name = 'lead:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Quote" t
WHERE d."organizationId" IS NULL AND d.name = 'quote:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Quote" t
WHERE d."organizationId" IS NULL AND d.name = 'quote:' || t.id || ':terms';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Invoice" t
WHERE d."organizationId" IS NULL AND d.name = 'invoice:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Communication" t
WHERE d."organizationId" IS NULL AND d.name = 'communication:' || t.id || ':body';

DELETE FROM "CollabDoc" WHERE "organizationId" IS NULL;

ALTER TABLE "CollabDoc" ALTER COLUMN "organizationId" SET NOT NULL;
