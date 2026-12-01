"use client";

import { useEffect, useRef, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { statusLabel, statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { ModuleAccessGrid } from "./module-access-grid";
import { updateUserAction, type UserActionState } from "./actions";
import { TRIAL_EMAIL_CHANGE_MESSAGE } from "@/modules/users/user.trial-rules";
import type { UserListItem, UserModuleAccessMap } from "@/modules/users/user.types";

const ROLES = statusOptions("role");
const initial: UserActionState = {};

export function UserEditDialog({
  user,
  open,
  onClose,
  actorIsOwner,
  emailLocked = false,
  moduleAccess,
}: {
  user: UserListItem;
  open: boolean;
  onClose: () => void;
  /** Solo l'owner vede/modifica ruolo e griglia permessi per modulo altrui. */
  actorIsOwner: boolean;
  /** Azienda in prova nata dalla registrazione: il servizio rifiuta il cambio, qui il campo e' bloccato. */
  emailLocked?: boolean;
  moduleAccess: UserModuleAccessMap;
}) {
  const [state, action, pending] = useFormAction(updateUserAction, initial);
  const [isActive, setIsActive] = useState(user.isActive);
  const [roleKey, setRoleKey] = useState(0);
  const [tab, setTab] = useState<"data" | "permessi">("data");
  const formRef = useRef<HTMLFormElement>(null);

  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  const targetIsOwner = user.role === "owner";
  // Un admin (non-owner) che apre la riga di un owner: il service rifiuta
  // comunque la mutation, ma qui evitiamo di mostrare un form modificabile
  // che fallirebbe sempre — meglio un messaggio esplicito.
  const readOnlyOwnerAccount = targetIsOwner && !actorIsOwner;
  const canEditRole = actorIsOwner && !targetIsOwner;

  // Resetta lo stato locale quando cambia l'utente selezionato
  useEffect(() => {
    setIsActive(user.isActive);
    setRoleKey((k) => k + 1);
    setTab("data");
  }, [user.id, user.isActive]);

  // Chiude il dialog al salvataggio riuscito
  useEffect(() => {
    if (state.ok) onClose();
  }, [state.ok, onClose]);

  const formContent = (
    <form ref={formRef} action={action} className="space-y-4">
      <input type="hidden" name="userId" value={user.id} />
      <input type="hidden" name="isActive" value={isActive ? "true" : "false"} />
      {!canEditRole ? <input type="hidden" name="role" value={user.role} /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="edit-name">Nome</Label>
          <Input id="edit-name" name="name" defaultValue={user.name} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="edit-email">Email</Label>
          <Input
            id="edit-email"
            name="email"
            type="email"
            defaultValue={user.email}
            required
            // readOnly e non disabled: un campo disattivato non viene inviato e l'email e' obbligatoria.
            readOnly={emailLocked}
            title={emailLocked ? TRIAL_EMAIL_CHANGE_MESSAGE : undefined}
          />
          {emailLocked ? (
            <p className="text-xs text-muted-foreground">{TRIAL_EMAIL_CHANGE_MESSAGE}</p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="edit-role">Ruolo</Label>
          {canEditRole ? (
            <Select key={roleKey} name="role" defaultValue={user.role}>
              <SelectTrigger id="edit-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="flex h-9 items-center">
              <Badge variant="outline">{statusLabel("role", user.role)}</Badge>
              {!actorIsOwner ? (
                <span className="ml-2 text-xs text-muted-foreground">
                  Solo l&apos;owner può cambiare i ruoli
                </span>
              ) : null}
            </div>
          )}
        </div>
        <div className="flex flex-col justify-end space-y-2 pb-0.5">
          <Label>Stato account</Label>
          <div className="flex items-center gap-3 h-9">
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Attivo" />
            <span className="text-sm text-muted-foreground">
              {isActive ? "Attivo" : "Disattivato"}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="edit-password">
          Nuova password{" "}
          <span className="text-muted-foreground font-normal">(opzionale)</span>
        </Label>
        <Input
          id="edit-password"
          name="newPassword"
          type="password"
          minLength={8}
          placeholder="Lascia vuoto per non modificarla"
          autoComplete="new-password"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="edit-discord">ID Discord</Label>
        <Input
          id="edit-discord"
          name="discordUserId"
          defaultValue={user.discordUserId ?? ""}
          placeholder="es. 123456789012345678"
        />
        <p className="text-xs text-muted-foreground">
          Deve essere l&apos;ID numerico (solo cifre): lo username (es. «@.fyruz») non
          produce un tag valido. Su Discord: Impostazioni → Avanzate → Modalità
          sviluppatore, poi tasto destro sul profilo → Copia ID utente.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="edit-gcal">Email Google Calendar</Label>
        <Input
          id="edit-gcal"
          name="googleCalendarEmail"
          type="email"
          defaultValue={user.googleCalendarEmail ?? ""}
          placeholder="es. mario.rossi@gmail.com"
        />
        <p className="text-xs text-muted-foreground">
          Usata per invitare l&apos;utente come ospite su Google Calendar quando
          qualcuno lo seleziona come interessato su un evento.
        </p>
      </div>

      <div className="flex items-center justify-end gap-3 pt-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Annulla
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : "Salva modifiche"}
        </Button>
      </div>

      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modifica utente</DialogTitle>
          <DialogDescription>
            {readOnlyOwnerAccount
              ? `${user.name} è un account owner: solo l'owner può modificarlo.`
              : `Modifica le informazioni di ${user.name}. La password è opzionale: lasciala vuota per non cambiarla.`}
          </DialogDescription>
        </DialogHeader>

        {readOnlyOwnerAccount ? (
          <div className="flex items-center justify-end pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Chiudi
            </Button>
          </div>
        ) : canEditRole ? (
          <Tabs value={tab} onValueChange={(v) => setTab(v as "data" | "permessi")}>
            <TabsList className="w-full">
              <TabsTrigger value="data" className="flex-1">
                Dati
              </TabsTrigger>
              <TabsTrigger value="permessi" className="flex-1">
                Permessi
              </TabsTrigger>
            </TabsList>
            <TabsContent value="data" className="pt-4">
              {formContent}
            </TabsContent>
            <TabsContent value="permessi" className="pt-4">
              <ModuleAccessGrid userId={user.id} initialAccess={moduleAccess} />
            </TabsContent>
          </Tabs>
        ) : (
          formContent
        )}
      </DialogContent>
    </Dialog>
  );
}
