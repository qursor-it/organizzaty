"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { copyToClipboard } from "@/lib/clipboard";

/**
 * URL pubblico di una proposta, ricalcolato lato client (serve `window.location`,
 * non disponibile server-side). Unica fonte per le due UI che lo mostrano:
 * il pannello laterale del dettaglio e il dialog di follow-up post-creazione.
 */
function usePublicUrl(token: string): string {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return `${origin}/call/${token}`;
}

async function copyLink(url: string): Promise<void> {
  // copyToClipboard ha il fallback per i contesti non-secure (board aperta via
  // IP in LAN su http), dove navigator.clipboard non esiste.
  if (await copyToClipboard(url)) toast.success("Link copiato");
  else toast.error("Copia non riuscita: copia il link a mano");
}

/**
 * Box copiabile del link pubblico: URL mono troncato + bottone "Copia".
 * Usata dal pannello laterale del dettaglio (con la propria intestazione
 * "Link per il destinatario esterno") e dal dialog di follow-up dopo la
 * creazione — sostituisce la vecchia PublicLinkBox duplicata nei due punti.
 */
export function ProposalPublicLinkBox({ token, className }: { token: string; className?: string }) {
  const url = usePublicUrl(token);

  return (
    <div className={cn("flex gap-1.5", className)}>
      <span className="flex h-8 min-w-0 flex-1 items-center overflow-hidden rounded-md border border-input bg-background px-2.5 font-mono text-xs whitespace-nowrap text-muted-foreground shadow-xs">
        {url}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 shrink-0"
        onClick={() => copyLink(url)}
      >
        <Copy className="size-3.5" />
        Copia
      </Button>
    </div>
  );
}

/** Bottone standalone "Copia link pubblico" per l'header del dettaglio. */
export function CopyPublicLinkButton({ token, className }: { token: string; className?: string }) {
  const url = usePublicUrl(token);
  return (
    <Button
      type="button"
      variant="outline"
      className={className}
      onClick={() => copyLink(url)}
    >
      <Copy className="size-4" />
      Copia link pubblico
    </Button>
  );
}
