"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { leaveOrganizationAction } from "./leave-organization-actions";
import type { LeaveOrganizationCardProps } from "./leave-organization-props";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

type Choice = "downloaded" | "skip" | null;

/**
 * "Scarica i tuoi dati e lascia l'azienda": riepilogo di cosa si cancella, scaricamento dell'archivio, una delle due
 * scelte, email riscritta e conferma (password o, senza, il rimando a "Password dimenticata", e il codice). La pagina decide se mostrarla; l'azione
 * ricontrolla tutto. Se riesce l'azione chiude la sessione e porta al login.
 */
export function LeaveOrganizationCard({ counts, lastOwner, keepsAccount, attachmentsOverCap, hasPassword, needsCode }: LeaveOrganizationCardProps) {
  const [choice, setChoice] = useState<Choice>(null);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (lastOwner) {
    return (
      <Card id="lascia-azienda">
        <CardHeader>
          <CardTitle className="text-base">Scarica i tuoi dati e lascia l&apos;azienda</CardTitle>
          <CardDescription>
            Sei l&apos;ultimo owner attivo: per uscire passa la proprietà o cancella l&apos;azienda.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      // Se riesce l'azione porta al login (redirect): qui si torna solo con un errore.
      const result = await leaveOrganizationAction({
        confirmEmail,
        password: hasPassword ? password : undefined,
        code: needsCode ? code : undefined,
        exportConfirmed: choice === "downloaded",
        skipExport: choice === "skip",
      });
      if (result && !result.ok) setError(result.error);
    });
  }

  return (
    <Card id="lascia-azienda" className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-base">Scarica i tuoi dati e lascia l&apos;azienda</CardTitle>
        <CardDescription>
          {keepsAccount ? "Uscendo da questa azienda il tuo account resta per le altre aziende a cui partecipi." : "Uscendo il tuo account viene cancellato."} Con te si cancellano: {plural(counts.personalRecords, "voce", "voci")} di finanza
          personale, {plural(counts.privateNotes, "nota privata", "note private")} e {plural(counts.personalEmails, "email personale", "email personali")}.
          Restano all&apos;azienda: {plural(counts.assignedTasks, "task assegnato a te", "task assegnati a te")}, che restano assegnati a &quot;Ex membro&quot;, e{" "}
          {plural(counts.draftQuotesAsIssuer, "preventivo in bozza che avevi emesso", "preventivi in bozza che avevi emesso")}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="max-w-md space-y-4">
          <div className="space-y-2">
            <a className="text-sm underline" href="/api/me/exit-export" download>
              Scarica l&apos;archivio dei tuoi dati
            </a>
            {attachmentsOverCap ? (
              <p role="status" className="text-sm text-muted-foreground">
                I tuoi allegati superano 100 MB: l&apos;archivio ne contiene solo una parte. Gli altri vanno persi con l&apos;uscita.
              </p>
            ) : null}
          </div>
          <fieldset className="space-y-2">
            <legend className="sr-only">Prima di uscire</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="exit-choice" checked={choice === "downloaded"} onChange={() => setChoice("downloaded")} />
              Ho scaricato l&apos;archivio
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="exit-choice" checked={choice === "skip"} onChange={() => setChoice("skip")} />
              Esco senza scaricare i miei dati
            </label>
          </fieldset>
          <div className="space-y-2">
            <Label htmlFor="leave-org-email">Riscrivi la tua email</Label>
            <Input id="leave-org-email" type="email" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} autoComplete="off" />
          </div>
          {hasPassword ? (
            <div className="space-y-2">
              <Label htmlFor="leave-org-password">La tua password</Label>
              <Input
                id="leave-org-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Il tuo account non ha una password: per confermare l&apos;uscita imposta prima una password da{" "}
                <Link href="/password-dimenticata" className="text-primary hover:underline">
                  Password dimenticata
                </Link>
                .
              </p>
            </div>
          )}
          {needsCode ? (
            <div className="space-y-2">
              <Label htmlFor="leave-org-code">Codice a due passaggi</Label>
              <Input id="leave-org-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="destructive" disabled={pending || choice === null || confirmEmail.trim() === ""}>
            Lascia l&apos;azienda
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
