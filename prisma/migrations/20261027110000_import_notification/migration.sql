-- Notifica dell'importazione completata. Un ADD VALUE non si usa nella transazione in cui nasce: sta in una migration a se.
ALTER TYPE "NotificationType" ADD VALUE 'import_done';
