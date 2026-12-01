"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestOrganizationDeletionAction } from "./actions";

/**
 * Zona pericolosa: l'owner chiede la cancellazione dell'azienda. Nome dell'azienda piu' password (senza password, il rimando a
 * "Password dimenticata") piu' il codice a due passaggi se attivo.
 * La pagina decide se mostrarla (owner, cloud, esecuzione accesa); l'azione ricontrolla tutto.
 */
export function DeleteOrganizationCard({
  organizationName,
  graceDays,
  hasPassword,
  needsCode,
}: {
  organizationName: string;
  graceDays: number;
  hasPassword: boolean;
  needsCode: boolean;
  /** Non piu' usato dalla scheda: la pagina lo passa ancora. */
  returnTo?: string;
}) {
  const [confirmName, setConfirmName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      // Se riesce l'azione porta a /bloccato (redirect): qui si torna solo con un errore.
      const result = await requestOrganizationDeletionAction({
        confirmName,
        password: hasPassword ? password : undefined,
        code: needsCode ? code : undefined,
      });
      if (result && !result.ok) setError(result.error);
    });
  }

  return (
    <Card id="cancella-azienda" className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-destructive">Cancella l&apos;azienda</CardTitle>
        <CardDescription>
          L&apos;azienda resta in sola consultazione per {graceDays} giorni: in questo tempo puoi scaricare i dati e, se ci ripensi, annullare.
          Passato il termine tutto viene cancellato per sempre: dati, file e documenti. Anche gli account dei colleghi che non hanno
          altre aziende vengono cancellati.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="max-w-md space-y-4">
          <div className="space-y-2">
            <Label htmlFor="delete-org-name">Scrivi il nome dell&apos;azienda: {organizationName}</Label>
            <Input id="delete-org-name" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" />
          </div>
          {hasPassword ? (
            <div className="space-y-2">
              <Label htmlFor="delete-org-password">La tua password</Label>
              <Input
                id="delete-org-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Il tuo account non ha una password: per confermare la cancellazione imposta prima una password da{" "}
                <Link href="/password-dimenticata" className="text-primary hover:underline">
                  Password dimenticata
                </Link>
                .
              </p>
            </div>
          )}
          {needsCode ? (
            <div className="space-y-2">
              <Label htmlFor="delete-org-code">Codice a due passaggi</Label>
              <Input
                id="delete-org-code"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="destructive" disabled={pending || confirmName.trim() === ""}>
            Cancella l&apos;azienda
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
