"use client";

import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Icona «carica» nell'header di una card Allegati (scheda cliente, pagina
 * progetto), accanto al menu delle azioni bulk.
 *
 * La card è un server component, quindi il bottone apre il file picker della
 * sezione allegati con lo stesso CustomEvent usato dall'azione rapida
 * «Allegato» (`openPickerEvent` di AttachmentSection). Il dispatch sta dentro
 * l'handler di click: l'input file accetta il `.click()` solo finché vale
 * l'attivazione utente.
 */
export function AttachmentsUploadButton({ openPickerEvent }: { openPickerEvent: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
      aria-label="Carica file"
      title="Carica file"
      onClick={() => {
        window.dispatchEvent(new CustomEvent(openPickerEvent));
      }}
    >
      <Upload className="h-4 w-4" />
    </Button>
  );
}
