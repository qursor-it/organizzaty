-- AlterEnum (TASK-100): il tipo "task" generico, che diventa il default.
-- Da solo in questa migration: un valore di enum aggiunto non è utilizzabile
-- nella stessa transazione, e la migration successiva lo usa.
ALTER TYPE "TaskType" ADD VALUE 'task' BEFORE 'bug';
