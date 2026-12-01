"use client";

import { useState } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { RichContent } from "@/components/editor/rich-content";
import { RichField } from "@/components/editor/rich-field";
import { formatRome } from "@/lib/datetime";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import type {
  CommunicationData,
  CommunicationDirection,
  CommunicationKind,
} from "@/modules/communications/communication.types";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import { useActionToast } from "./use-action-toast";
import { useActionSuccess } from "./use-action-success";
import {
  addCommunicationAction,
  deleteCommunicationAction,
  updateCommunicationAction,
  type CommunicationState,
} from "./communications-actions";

/** Valore per un input datetime-local nell'orario locale (non UTC). */
function toLocalInputValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export function CommunicationsSection({
  clientId,
  leadId,
  path,
  communications,
  currentUserId,
  canDeleteAny,
  defaultDirection = "inbound",
  showDuration = true,
}: {
  clientId?: string;
  leadId?: string;
  path: string;
  communications: CommunicationData[];
  currentUserId: string;
  canDeleteAny: boolean;
  defaultDirection?: CommunicationDirection;
  showDuration?: boolean;
}) {
  const [state, action, pending] = useFormAction(
    addCommunicationAction,
    {} as CommunicationState,
  );
  const [kind, setKind] = useState<CommunicationKind>("email");
  const [body, setBody] = useState("");
  // Incrementato dopo ogni creazione riuscita: forza il remount di RichField
  // (mode="create") così l'editor riparte vuoto — non è un input controllato,
  // non basta azzerare `body` (usato solo come defaultValue iniziale).
  const [resetKey, setResetKey] = useState(0);
  const [nowLocal] = useState(() => toLocalInputValue(new Date()));
  const [editingId, setEditingId] = useState<string | null>(null);

  useActionSuccess(state, () => {
    setBody("");
    setResetKey((k) => k + 1);
  });

  function deleteCommunicationWithPath(formData: FormData) {
    formData.set("path", path);
    return deleteCommunicationAction(formData);
  }

  const editing = communications.find((c) => c.id === editingId) ?? null;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {communications.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nessuna comunicazione registrata.
          </p>
        ) : (
          communications.map((c) => {
            const canManage = canDeleteAny || c.createdById === currentUserId;
            return (
              <Collapsible key={c.id} className="rounded-lg border">
                <div className="flex items-center gap-2 p-3">
                  <CollapsibleTrigger className="flex flex-1 flex-wrap items-center gap-2 text-left">
                    <StatusBadge kind="communicationKind" value={c.kind} />
                    <StatusBadge
                      kind="communicationDirection"
                      value={c.direction}
                    />
                    {c.subject ? (
                      <span className="text-sm font-medium">{c.subject}</span>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {formatRome(c.occurredAt, {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </CollapsibleTrigger>
                  <div className="flex shrink-0 items-center gap-2">
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => setEditingId(c.id)}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="h-3 w-3" />
                        Modifica
                      </button>
                    ) : null}
                    {canManage ? (
                      <ConfirmDeleteButton
                        id={c.id}
                        action={deleteCommunicationWithPath}
                        title="Eliminare la comunicazione?"
                        description="Il log della comunicazione verrà eliminato definitivamente."
                        success="Comunicazione eliminata"
                        trigger={
                          <button
                            type="button"
                            className="text-xs text-muted-foreground hover:text-destructive"
                          >
                            Elimina
                          </button>
                        }
                      />
                    ) : null}
                    <CollapsibleTrigger className="group shrink-0 rounded p-1 text-muted-foreground hover:bg-muted">
                      <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
                    </CollapsibleTrigger>
                  </div>
                </div>
                <CollapsibleContent>
                  <div className="border-t px-3 pb-3 pt-2">
                    {c.fromAddress || c.toAddresses ? (
                      <p className="mb-1 text-xs text-muted-foreground">
                        {[c.fromAddress, c.toAddresses].filter(Boolean).join(" → ")}
                      </p>
                    ) : null}
                    <RichContent content={c.body} className="prose prose-sm dark:prose-invert max-w-none text-sm" />
                    <div className="mt-1 text-xs text-muted-foreground">
                      {c.createdByName ?? "—"}
                      {c.durationMinutes ? ` · ${c.durationMinutes} min` : ""}
                    </div>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            );
          })
        )}
      </div>

      <form action={action} className="space-y-3 rounded-lg border p-3">
        {clientId ? <input type="hidden" name="clientId" value={clientId} /> : null}
        {leadId ? <input type="hidden" name="leadId" value={leadId} /> : null}
        <input type="hidden" name="path" value={path} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="comm-kind">Tipo</Label>
            <Select
              name="kind"
              value={kind}
              onValueChange={(value) => setKind(value as CommunicationKind)}
            >
              <SelectTrigger id="comm-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions("communicationKind").map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="comm-direction">Direzione</Label>
            <Select name="direction" defaultValue={defaultDirection}>
              <SelectTrigger id="comm-direction" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions("communicationDirection").map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="comm-subject">Oggetto</Label>
          <Input id="comm-subject" name="subject" placeholder="Oggetto (facoltativo)" />
        </div>

        {kind === "email" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="comm-from">Da</Label>
              <Input id="comm-from" name="fromAddress" placeholder="mittente@…" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="comm-to">A</Label>
              <Input id="comm-to" name="toAddresses" placeholder="destinatario@…" />
            </div>
          </div>
        ) : showDuration ? (
          <div className="space-y-2">
            <Label htmlFor="comm-duration">Durata (minuti)</Label>
            <Input
              id="comm-duration"
              name="durationMinutes"
              type="number"
              min={1}
              placeholder="es. 30"
            />
          </div>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="comm-occurredAt">Data e ora</Label>
          <Input
            id="comm-occurredAt"
            name="occurredAt"
            type="datetime-local"
            defaultValue={nowLocal}
          />
        </div>

        <div className="space-y-2">
          <Label>Contenuto</Label>
          <RichField
            key={resetKey}
            mode="create"
            name="body"
            defaultValue={body}
            onChange={setBody}
            minHeightPx={100}
            placeholder={
              kind === "email"
                ? "Testo dell'email…"
                : "Sintesi della conversazione…"
            }
          />
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={pending || !body.trim()}>
            {pending ? "Salvataggio…" : "Registra"}
          </Button>
          {state.error ? (
            <span className="text-sm text-destructive">{state.error}</span>
          ) : null}
        </div>
      </form>

      {editing ? (
        <CommunicationEditDialog
          key={editing.id}
          communication={editing}
          showDuration={showDuration}
          open
          onOpenChange={(open) => {
            if (!open) setEditingId(null);
          }}
        />
      ) : null}
    </div>
  );
}

function CommunicationEditDialog({
  communication,
  showDuration,
  open,
  onOpenChange,
}: {
  communication: CommunicationData;
  showDuration: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useFormAction(
    updateCommunicationAction,
    {} as CommunicationState,
  );
  const [kind, setKind] = useState<CommunicationKind>(communication.kind);

  useActionToast(state, "Comunicazione aggiornata");

  useActionSuccess(state, () => onOpenChange(false));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modifica comunicazione</DialogTitle>
        </DialogHeader>
        <form
          id={`comm-edit-form-${communication.id}`}
          action={action}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1"
        >
          <input type="hidden" name="id" value={communication.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ce-kind">Tipo</Label>
              <Select
                name="kind"
                value={kind}
                onValueChange={(value) => setKind(value as CommunicationKind)}
              >
                <SelectTrigger id="ce-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions("communicationKind").map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ce-direction">Direzione</Label>
              <Select name="direction" defaultValue={communication.direction}>
                <SelectTrigger id="ce-direction" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions("communicationDirection").map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ce-subject">Oggetto</Label>
            <Input
              id="ce-subject"
              name="subject"
              defaultValue={communication.subject ?? ""}
              placeholder="Oggetto (facoltativo)"
            />
          </div>

          {kind === "email" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ce-from">Da</Label>
                <Input
                  id="ce-from"
                  name="fromAddress"
                  defaultValue={communication.fromAddress ?? ""}
                  placeholder="mittente@…"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ce-to">A</Label>
                <Input
                  id="ce-to"
                  name="toAddresses"
                  defaultValue={communication.toAddresses ?? ""}
                  placeholder="destinatario@…"
                />
              </div>
            </div>
          ) : showDuration ? (
            <div className="space-y-2">
              <Label htmlFor="ce-duration">Durata (minuti)</Label>
              <Input
                id="ce-duration"
                name="durationMinutes"
                type="number"
                min={1}
                defaultValue={communication.durationMinutes ?? ""}
                placeholder="es. 30"
              />
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="ce-occurredAt">Data e ora</Label>
            <Input
              id="ce-occurredAt"
              name="occurredAt"
              type="datetime-local"
              defaultValue={toLocalInputValue(new Date(communication.occurredAt))}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <Label>Contenuto</Label>
            {/*
              Editor collaborativo realtime (Yjs + Hocuspocus): il contenuto
              NON viaggia con questo form (vedi updateCommunicationAction), lo
              persiste live il sidecar collab. `key` sul dialog padre rimonta
              provider/Y.Doc quando si passa a un'altra comunicazione.
            */}
            <RichField
              mode="edit"
              entity="communication"
              id={communication.id}
              field="body"
              fallbackValue={communication.body}
              minHeightPx={160}
              className="flex min-h-0 flex-1 flex-col"
              editorClassName="flex-1 overflow-auto"
            />
          </div>
        </form>

        <div className="flex items-center gap-3 border-t pt-3">
          <Button
            type="submit"
            form={`comm-edit-form-${communication.id}`}
            size="sm"
            disabled={pending}
          >
            {pending ? "Salvataggio…" : "Salva"}
          </Button>
          {state.error ? (
            <span className="text-sm text-destructive">{state.error}</span>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
