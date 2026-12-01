"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

/**
 * URL pubblico di una condivisione, ricalcolato lato client (serve
 * `window.location`, non disponibile server-side) — gemello di
 * `usePublicUrl` delle proposte di call, con il percorso `/s/<token>`.
 */
function usePublicUrl(token: string): string {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return `${origin}/s/${token}`;
}

/**
 * Copia con il fallback per i contesti non-secure (accesso via IP LAN in
 * http, dove `navigator.clipboard` non esiste): il gestionale gira anche così
 * e un link che non si copia è un link inutile.
 */
async function copyLink(url: string): Promise<void> {
  const ok = await copyToClipboard(url);
  if (ok) toast.success("Link copiato");
  else toast.error("Copia non riuscita");
}

/**
 * Box copiabile del link pubblico: URL mono troncato + bottone "Copia".
 * Fotocopia di `ProposalPublicLinkBox` — lo usano il follow-up dopo la
 * creazione e il dialog di gestione file.
 */
export function SharePublicLinkBox({
  token,
  className,
}: {
  token: string;
  className?: string;
}) {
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
        onClick={() => void copyLink(url)}
      >
        <Copy className="size-3.5" />
        Copia
      </Button>
    </div>
  );
}

/**
 * Copia il link senza mostrarlo: voce "Copia link" del menu di riga, dove non
 * c'è spazio per il box e il token non deve comparire in tabella.
 */
export function useCopyShareLink(token: string): () => void {
  const url = usePublicUrl(token);
  return () => void copyLink(url);
}

/**
 * Bottone "copia" a sola icona: righe strette (la card della scheda cliente),
 * dove non c'è spazio né per il box né per un kebab di riga. L'etichetta
 * accessibile porta il titolo, altrimenti in una lista di righe uguali il
 * lettore di schermo annuncerebbe N volte "Copia link".
 */
export function ShareCopyLinkButton({
  token,
  title,
}: {
  token: string;
  title: string;
}) {
  const copy = useCopyShareLink(token);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Copia link: ${title}`}
      onClick={copy}
    >
      <Copy className="size-3.5" />
    </Button>
  );
}
