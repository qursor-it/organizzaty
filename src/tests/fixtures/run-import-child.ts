import { writeFile } from "node:fs/promises";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { runImportJob, type ImportPhase } from "@/modules/imports/import.job";

/**
 * Processo figlio del test di interruzione: esegue `runImportJob` (argomenti: jobId, cartella dello storage).
 * Con una fase (3o argomento) e un file marcatore (4o): quando il job entra in quella fase scrive il marcatore,
 * stampa `PAUSED` e attende per sempre, cosi' il test sa con certezza dove si trova prima di ucciderlo.
 */
const [jobId, root, targetPhase, marker] = process.argv.slice(2);
runImportJob(jobId, {
  storage: new LocalFileStorageProvider(root),
  onPhase: targetPhase
    ? async (phase: ImportPhase) => {
        if (phase !== targetPhase) return;
        if (marker) await writeFile(marker, phase);
        process.stdout.write("PAUSED\n");
        setInterval(() => undefined, 1 << 30);
        await new Promise<never>(() => undefined);
      }
    : undefined,
}).then(() => process.exit(0));
