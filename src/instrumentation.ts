/**
 * Avvio del server Next. Il controllo vive in un file a parte, importato solo nel
 * runtime Node: il middleware fa compilare questo file anche per Edge, dove
 * `process.exit` non esiste.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
