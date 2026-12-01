-- Valore nuovo per l'avviso di fine prova.
-- Un ADD VALUE non si usa nella stessa transazione in cui nasce: sta in una migration a se.
ALTER TYPE "NotificationType" ADD VALUE 'subscription_warning';
