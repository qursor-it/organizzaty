import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isModuleDisabled } from "@/lib/access-control/core";
import type { ModuleKey } from "@/lib/access-control/modules";
import { getCurrentUser } from "@/lib/auth";
import { canManageModules } from "@/modules/settings/settings.permissions";

/**
 * Guardia delle pagine di un modulo spento dall'azienda: al posto della pagina
 * (che altrimenti cadrebbe sulla pagina d'errore, perché i service negano) dice
 * che il modulo non è attivo e dove riaccenderlo. Si usa nel layout.tsx della
 * cartella del modulo, così copre anche le pagine di dettaglio. Senza utente
 * lascia passare: il redirect al login lo fa la pagina.
 */
export async function ModuleGate({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const actor = await getCurrentUser();
  if (!actor || !isModuleDisabled(actor, module)) return children;
  const canManage = canManageModules(actor);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Modulo non attivo</CardTitle>
        <CardDescription>
          {canManage
            ? "Questo modulo è spento per l'azienda. Attivalo dalle impostazioni: i dati sono ancora lì."
            : "Questo modulo è spento per l'azienda. Può riattivarlo l'owner dalle impostazioni."}
        </CardDescription>
      </CardHeader>
      {canManage ? (
        <CardContent>
          <Button asChild>
            <Link href="/dashboard/impostazioni#moduli">Vai alle impostazioni</Link>
          </Button>
        </CardContent>
      ) : null}
    </Card>
  );
}
