import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CORE_MODULE_LABELS, disabledGroupKeys, TOGGLEABLE_MODULE_GROUPS } from "@/lib/access-control/modules";
import { ToastForm } from "../_components/toast-form";
import { updateDisabledModulesAction } from "./actions";

/**
 * Card «Moduli»: l'owner spegne le parti della board che l'azienda non usa.
 * Un modulo spento sparisce dalla sidebar e le sue pagine lo dicono; i dati restano.
 * Gli altri vedono lo stato ma non lo cambiano (lo ricontrolla il service).
 */
export function ModulesCard({ disabledModules, canManage }: { disabledModules: string[]; canManage: boolean }) {
  const disabled = new Set<string>(disabledGroupKeys(disabledModules));
  return (
    <Card id="moduli-attivi">
      <CardHeader>
        <CardTitle>Moduli aggiuntivi</CardTitle>
        <CardDescription>
          Spegni i moduli aggiuntivi che non usi: spariscono dal menu per tutti, owner compreso. I dati non si
          cancellano e tornano visibili quando riaccendi il modulo. Il connettore Claude si accende e si spegne nella
          sua sezione.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Sempre attivi: {CORE_MODULE_LABELS.join(", ")}.
        </p>
        <ToastForm action={updateDisabledModulesAction} success="Moduli aggiornati" className="space-y-4">
          <ul className="grid gap-3 sm:grid-cols-2">
            {TOGGLEABLE_MODULE_GROUPS.map((g) => (
              <li key={g.key} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <Label htmlFor={`modulo-${g.key}`}>{g.label}</Label>
                <Switch
                  id={`modulo-${g.key}`}
                  name="enabled"
                  value={g.key}
                  defaultChecked={!disabled.has(g.key)}
                  disabled={!canManage}
                />
              </li>
            ))}
          </ul>
          {canManage ? (
            <Button type="submit">Salva</Button>
          ) : (
            <p className="text-sm text-muted-foreground">Solo l&apos;owner può accendere o spegnere i moduli.</p>
          )}
        </ToastForm>
      </CardContent>
    </Card>
  );
}
