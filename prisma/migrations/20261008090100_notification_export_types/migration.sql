-- Due valori nuovi per le notifiche dell'esportazione dell'azienda.
-- Un ADD VALUE non si usa nella stessa transazione in cui nasce: sta in una migration a se.
ALTER TYPE "NotificationType" ADD VALUE 'export_ready';
ALTER TYPE "NotificationType" ADD VALUE 'export_failed';
