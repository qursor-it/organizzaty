"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Il link dell'invito, mostrato quando l'app non puo' mandare l'email. Arriva solo dalla risposta
 * della creazione o del rinvio e vive solo nello stato di chi lo mostra: chiusa la finestra non si
 * recupera piu' (il database ha solo l'hash del token).
 */
export function InvitationLinkNotice({ link, email }: { link: string; email: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Senza permesso per gli appunti si seleziona il campo, da copiare a mano.
      document.getElementById("invitation-link")?.focus();
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm" role="alert">
        L&apos;invio delle email non è ancora attivo: manda tu questo link a {email}. Non sarà più visibile
        dopo aver chiuso questa finestra.
      </p>
      <div className="space-y-2">
        <Label htmlFor="invitation-link">Link dell&apos;invito</Label>
        <div className="flex gap-2">
          <Input
            id="invitation-link"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="font-mono text-xs"
          />
          <Button type="button" variant="outline" onClick={copy} className="shrink-0">
            {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
            {copied ? "Copiato" : "Copia link"}
          </Button>
        </div>
      </div>
    </div>
  );
}
