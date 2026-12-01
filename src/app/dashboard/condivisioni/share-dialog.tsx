"use client";

import { useEffect, useState } from "react";
import { PlusCircle } from "lucide-react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { dayKeyInTz } from "@/lib/datetime";
import type { FileShareType } from "@/modules/file-shares/file-share.types";
import {
  createShareAction,
  updateShareAction,
  type ShareActionState,
} from "./actions";
import { SharePublicLinkBox } from "./share-public-link";

const INITIAL: ShareActionState = {};

/** Dati della condivisione in modifica (niente password: si cambia altrove). */
export interface ShareEditData {
  id: string;
  title: string;
  description: string | null;
  clientId: string | null;
  /** "YYYY-MM-DD" per `<input type="date">`, "" se il link non scade. */
  expiresAtInput: string;
}

/**
 * Oggi in formato "YYYY-MM-DD", nel fuso del gestionale: è il primo giorno
 * scegliibile. Oggi è ammesso — lo schema porta una scadenza scelta come
 * giorno alla FINE di quel giorno, quindi "oggi" significa "scade stasera".
 * Non `toISOString()`: prima delle 01:00/02:00 italiane la data UTC è ancora
 * quella di ieri, e il campo bloccherebbe il giorno corrente.
 */
function todayInput(): string {
  return dayKeyInTz(new Date());
}

/**
 * Dialog di creazione/modifica di una condivisione. Un solo componente per i
 * due gesti perché i campi sono gli stessi: cambiano solo l'azione e le tre
 * cose che esistono alla sola creazione — il tipo (un invio non diventa una
 * richiesta), la password (dopo si reimposta dal menu) e il follow-up col link
 * da copiare.
 *
 * In modifica l'apertura la controlla il chiamante (il menu della riga); in
 * creazione il dialog porta il proprio bottone, a meno che non riceva `open`.
 */
export function ShareDialog({
  clients,
  defaultType = "download",
  defaultClientId = "",
  share,
  sourceFile,
  open: openProp,
  onOpenChange,
}: {
  clients: { id: string; name: string }[];
  /** Tipo proposto in creazione: quello del tab da cui si apre. */
  defaultType?: FileShareType;
  /**
   * Cliente precompilato in creazione: lo usa il quick-create della scheda
   * cliente, dove la condivisione nasce già intestata a chi si sta guardando.
   * Ignorato in modifica, dove il cliente lo porta la riga (`share.clientId`).
   */
  defaultClientId?: string;
  /** Presente = modifica. */
  share?: ShareEditData;
  /**
   * Creazione dalla sezione File: il link nasce con una copia di questo file.
   * Tipo (invio) e cliente (quello del file) li decide il service.
   */
  sourceFile?: { id: string; fileName: string };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isEdit = share !== undefined;
  const controlled = openProp !== undefined;
  const [selfOpen, setSelfOpen] = useState(false);
  const open = controlled ? openProp : selfOpen;

  const [title, setTitle] = useState(share?.title ?? sourceFile?.fileName ?? "");
  const [description, setDescription] = useState(share?.description ?? "");
  const [clientId, setClientId] = useState(share?.clientId ?? defaultClientId);
  const [expiresAt, setExpiresAt] = useState(share?.expiresAtInput ?? "");
  // Link della condivisione appena creata: finché c'è, il dialog mostra il
  // follow-up invece del form.
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const [state, action, pending] = useFormAction(
    isEdit ? updateShareAction : createShareAction,
    INITIAL,
  );
  useActionToast(state);

  const formId = `share-form-${share?.id ?? sourceFile?.id ?? "new"}`;

  function setOpen(next: boolean) {
    if (controlled) onOpenChange?.(next);
    else setSelfOpen(next);
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      // Riapertura: i campi ripartono dai valori correnti della riga (in
      // modifica) o dai default di creazione (cliente precompilato incluso),
      // senza strascichi del giro prima.
      setTitle(share?.title ?? sourceFile?.fileName ?? "");
      setDescription(share?.description ?? "");
      setClientId(share?.clientId ?? defaultClientId);
      setExpiresAt(share?.expiresAtInput ?? "");
      setCreatedToken(null);
    }
  }

  useEffect(() => {
    if (!state.ok) return;
    // Creazione riuscita: il form lascia il posto al link da copiare. In
    // modifica (o senza token, che non dovrebbe capitare) si chiude e basta.
    if (!isEdit && state.publicToken) {
      setCreatedToken(state.publicToken);
      return;
    }
    if (controlled) onOpenChange?.(false);
    else setSelfOpen(false);
  }, [state, isEdit, controlled, onOpenChange]);

  const clientOptions = [
    { value: "", label: "Nessun cliente" },
    ...clients.map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <>
      {controlled ? null : (
        <Button onClick={() => handleOpenChange(true)}>
          <PlusCircle className="mr-2 size-4" />
          Nuova condivisione
        </Button>
      )}

      <ResponsiveModal
        open={open}
        onOpenChange={handleOpenChange}
        title={
          createdToken
            ? "Link pronto"
            : isEdit
              ? "Modifica condivisione"
              : sourceFile
                ? "Condividi tramite link"
                : "Nuova condivisione"
        }
        description={
          createdToken
            ? "Manda questo link al destinatario, insieme alla password."
            : isEdit
              ? "Titolo, descrizione, cliente e scadenza del link."
              : "Un link protetto da password per mandare o ricevere file da fuori."
        }
        footer={
          createdToken ? undefined : (
            <ModalFormFooter
              formId={formId}
              submitLabel={isEdit ? "Salva" : "Crea condivisione"}
              pendingLabel={isEdit ? "Salvataggio…" : "Creazione…"}
              pending={pending}
              disabled={title.trim().length === 0}
              onCancel={() => handleOpenChange(false)}
              error={state.error}
            />
          )
        }
      >
        {createdToken ? (
          <div className="space-y-3">
            <SharePublicLinkBox token={createdToken} />
            <p className="text-sm text-muted-foreground">
              La password non è recuperabile: se la perdi, reimpostala dal menu
              della riga.
            </p>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => handleOpenChange(false)}
            >
              Chiudi
            </Button>
          </div>
        ) : (
          <form id={formId} action={action} className="space-y-4">
            {isEdit ? <input type="hidden" name="id" value={share.id} /> : null}
            {sourceFile ? <input type="hidden" name="attachmentId" value={sourceFile.id} /> : null}

            <div className="space-y-2">
              <Label htmlFor={`${formId}-title`}>Titolo</Label>
              <Input
                id={`${formId}-title`}
                name="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                placeholder="Es. Materiali del sito"
                required
              />
            </div>

            {isEdit || sourceFile ? null : (
              <div className="space-y-2">
                <Label htmlFor={`${formId}-type`}>Tipo</Label>
                <Select name="type" defaultValue={defaultType}>
                  <SelectTrigger id={`${formId}-type`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="download">
                      Invio file — mando io dei file
                    </SelectItem>
                    <SelectItem value="upload">
                      Richiesta file — li ricevo da fuori
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Il tipo non si cambia più dopo la creazione.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor={`${formId}-desc`}>Descrizione (opz.)</Label>
              <Textarea
                id={`${formId}-desc`}
                name="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
                placeholder="Due righe per chi apre il link"
                className="min-h-16"
              />
            </div>

            {sourceFile ? null : (
            <div className="space-y-2">
              <Label htmlFor={`${formId}-client`}>Cliente (opz.)</Label>
              <Combobox
                id={`${formId}-client`}
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clientOptions}
                placeholder="Nessun cliente"
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
              <p className="text-xs text-muted-foreground">
                I file finiscono nella cartella del cliente scelto.
              </p>
            </div>
            )}

            {isEdit ? null : (
              <div className="space-y-2">
                <Label htmlFor={`${formId}-password`}>Password</Label>
                <Input
                  id={`${formId}-password`}
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Da 8 a 72 caratteri. Serve a chi apre il link: comunicagliela
                  su un canale diverso.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor={`${formId}-expires`}>Scadenza (opz.)</Label>
              <Input
                id={`${formId}-expires`}
                name="expiresAt"
                type="date"
                min={todayInput()}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Il link smette di funzionare a fine giornata. Senza scadenza
                resta valido finché non lo revochi.
              </p>
            </div>
          </form>
        )}
      </ResponsiveModal>
    </>
  );
}
