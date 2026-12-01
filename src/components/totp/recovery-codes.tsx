"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

/** I codici di recupero appena generati: si vedono una volta sola, con "Copia". Usata da Profilo e pannello. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <ul
        className={cn("grid grid-cols-2 gap-2 rounded-lg border p-3 font-mono text-sm", TONE_PANEL_CLASS.warning)}
        aria-label="Codici di recupero"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard.writeText(codes.join("\n"));
          setCopied(true);
        }}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? "Copiati" : "Copia"}
      </Button>
    </div>
  );
}
