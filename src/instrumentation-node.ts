// Questo file e' un modulo: l'import dinamico in instrumentation.ts lo richiede.
export {};

// Una volta per processo, senza bloccare l'avvio: quale ruolo usa l'app e se la
// RLS vale (src/lib/db.ts). Non gira nel build ne' nei test unit.
if (process.env.NEXT_PHASE !== "phase-production-build") {
  void import("@/lib/db").then((m) => m.logDatabaseRole()).catch(() => undefined);
}

// Esportazione dell'azienda: un job rimasto `running` da prima del riavvio non
// finira' mai, e il suo database temporaneo resta li'. Si chiude tutto qui, in un
// try che non blocca l'avvio. Non nel build.
if (process.env.NEXT_PHASE !== "phase-production-build") {
  void import("@/modules/exports/export.job")
    .then((m) => m.cleanupExports({ onStartup: true }))
    .catch((error) => console.error("[export] pulizia all'avvio fallita:", error));
}

// Importazione nel cloud (C3): stessa pulizia, per i job `running` interrotti, i
// database `hub_import_*` orfani e gli upload fermi da piu' di 24 ore.
if (process.env.NEXT_PHASE !== "phase-production-build") {
  void import("@/modules/imports/import.job")
    .then((m) => m.cleanupImports())
    .catch((error) => console.error("[import] pulizia all'avvio fallita:", error));
}
