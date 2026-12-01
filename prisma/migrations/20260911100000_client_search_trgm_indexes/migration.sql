-- Abilita l'estensione pg_trgm per indici trigram (ricerca ILIKE performante).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Client: ricerca per nome, email, P.IVA
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Client_name_trgm" ON "Client" USING gin ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Client_primaryEmail_trgm" ON "Client" USING gin ("primaryEmail" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Client_vatNumber_trgm" ON "Client" USING gin ("vatNumber" gin_trgm_ops);

-- Lead: ricerca per nome referente, azienda, email
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_name_trgm" ON "Lead" USING gin ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_companyName_trgm" ON "Lead" USING gin ("companyName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_email_trgm" ON "Lead" USING gin ("email" gin_trgm_ops);

-- Project: ricerca per nome progetto
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Project_name_trgm" ON "Project" USING gin ("name" gin_trgm_ops);

-- Task: ricerca per titolo
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Task_title_trgm" ON "Task" USING gin ("title" gin_trgm_ops);

-- Note: ricerca per titolo (content escluso: troppo grande per trigram, candidato a full-text search)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Note_title_trgm" ON "Note" USING gin ("title" gin_trgm_ops);

-- Invoice: ricerca per numero fattura
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Invoice_number_trgm" ON "Invoice" USING gin ("number" gin_trgm_ops);

-- Quote: ricerca per numero e titolo preventivo
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Quote_number_trgm" ON "Quote" USING gin ("number" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Quote_title_trgm" ON "Quote" USING gin ("title" gin_trgm_ops);

-- MoneyMovement: ricerca per causale
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MoneyMovement_reason_trgm" ON "MoneyMovement" USING gin ("reason" gin_trgm_ops);

-- CallProposal: ricerca per titolo
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CallProposal_title_trgm" ON "CallProposal" USING gin ("title" gin_trgm_ops);
