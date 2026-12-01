"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { TRIAL_USER_CREATION_MESSAGE } from "@/modules/users/user.trial-rules";
import { CreateUserWithPasswordForm } from "./create-user-with-password-form";

/**
 * Voce secondaria accanto a "Invita per email": crea l'accesso subito, con una password scelta da
 * chi lo crea. La mostra la pagina solo all'owner. Il submit vive dentro il modulo (componente
 * esterno a questo file): niente footer, il bottone resta nel corpo della finestra.
 */
export function CreateUserWithPasswordDialog({ restricted = false }: { restricted?: boolean }) {
  const [open, setOpen] = useState(false);

  // Azienda in prova nata dalla registrazione: il servizio rifiuta, qui il controllo si spegne.
  if (restricted) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Button variant="ghost" disabled title={TRIAL_USER_CREATION_MESSAGE}>
          <KeyRound className="mr-2 h-4 w-4" />
          Crea con password
        </Button>
        <p className="max-w-64 text-xs text-muted-foreground">{TRIAL_USER_CREATION_MESSAGE}</p>
      </div>
    );
  }

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <KeyRound className="mr-2 h-4 w-4" />
        Crea con password
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Crea con password"
        description="Crea l'accesso subito, scegliendo tu la password da comunicare. Per lasciarla scegliere alla persona usa Invita per email. Il profilo fiscale si compila dalla pagina Profilo."
      >
        <CreateUserWithPasswordForm onSuccess={() => setOpen(false)} />
      </ResponsiveModal>
    </>
  );
}
