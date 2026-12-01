/**
 * Magic bytes dei formati raster ammessi per le immagini dell'applicazione
 * caricate a mano (logo della board, firma degli utenti).
 *
 * Il tipo dichiarato dal browser non basta: è la stessa barriera che la
 * pipeline allegati applica a ogni file caricato. Un formato fuori elenco non
 * corrisponde mai.
 */
export function matchesImageSignature(mimeType: string, data: Buffer): boolean {
  switch (mimeType) {
    case "image/png":
      return startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith(data, [0xff, 0xd8, 0xff]);
    case "image/webp":
      // Contenitore RIFF con il marcatore "WEBP" all'offset 8.
      return (
        startsWith(data, [0x52, 0x49, 0x46, 0x46]) &&
        data.length >= 12 &&
        startsWith(data.subarray(8, 12), [0x57, 0x45, 0x42, 0x50])
      );
    default:
      return false;
  }
}

function startsWith(data: Buffer, signature: number[]): boolean {
  if (data.length < signature.length) return false;
  return signature.every((byte, i) => data[i] === byte);
}
