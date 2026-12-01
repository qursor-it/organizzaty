"use client";

import { useReadOnly } from "@/components/read-only/read-only-context";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, ChevronsUpDown, Folder, Lock, PenTool, Table2, Type } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Combobox } from "@/components/ui/combobox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteKind } from "@/modules/notes/note.types";
import { QuickRow, TitleField } from "../calendario/shared-fields";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { useActionToast } from "../_components/use-action-toast";
import { createNoteAction, type NoteState } from "./actions";
import { buildFolderTree, flattenFolderTree, folderPathLabel } from "./note-folder-tree";
import { noteHref } from "./note-utils";
import { VisibilityPicker, type VisibilityValue } from "./visibility-picker";

type NoteTypeChoice = "TEXT" | "CANVAS" | "SHEET";

function FolderPicker({
  folderId,
  onFolderIdChange,
  folders,
}: {
  folderId: string;
  onFolderIdChange: (id: string) => void;
  folders: NoteFolderData[];
}) {
  const [open, setOpen] = useState(false);
  const flat = flattenFolderTree(buildFolderTree(folders));
  const label = folderPathLabel(folders, folderId || null) ?? "Nessuna cartella";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
        >
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-72 w-64 overflow-y-auto p-1">
        <button
          type="button"
          onClick={() => {
            onFolderIdChange("");
            setOpen(false);
          }}
          className={cn(
            "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted",
            !folderId && "bg-muted font-medium",
          )}
        >
          Nessuna cartella
        </button>
        {flat.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              onFolderIdChange(f.id);
              setOpen(false);
            }}
            style={{ paddingLeft: `${8 + f.depth * 16}px` }}
            className={cn(
              "flex w-full items-center truncate rounded-sm py-1.5 pr-2 text-left text-sm hover:bg-muted",
              folderId === f.id && "bg-muted font-medium",
            )}
          >
            {f.name}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Creazione nota in stile "quick entry" (ResponsiveModal — bottom sheet su
 * mobile): segmented Testo/Canvas, titolo grande senza bordi, righe icona per
 * cartella/cliente/visibilità, editor. Supporta sia uso controllato (`open`/
 * `onOpenChange` passati dalla board, un'unica istanza condivisa da bottone
 * header + FAB + tile di griglia) sia non controllato (trigger interno,
 * usato dalla tab Note della scheda cliente).
 */
export function NoteCreateDialog({
  open: openProp,
  onOpenChange: onOpenChangeProp,
  trigger,
  kind = "NOTE",
  folders = [],
  clients,
  defaultFolderId,
  fixedClientId,
  fixedProjectId,
  users = [],
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Sezione di destinazione. `"KNOWLEDGE"` fissa il kind (non è una scelta
   * dell'utente: dipende dalla board che apre il dialog); `folders` deve
   * essere l'albero della stessa sezione (il service rifiuta una cartella
   * dell'altra). Default `"NOTE"`: i call site esistenti non cambiano.
   */
  kind?: NoteKind;
  /** Trigger custom, solo in modalità non controllata (default: bottone "+ Nuova nota"). */
  trigger?: React.ReactNode;
  /** Cartelle visibili della sezione `kind` (picker "Cartella"). Omesso dove non serve (es. tab cliente). */
  folders?: NoteFolderData[];
  clients: { id: string; name: string }[];
  /** Cartella preselezionata (board dentro una cartella reale). */
  defaultFolderId?: string;
  /** Se valorizzato, la nota nasce già agganciata a questo cliente: righe Cartella e Cliente nascoste. */
  fixedClientId?: string;
  /** Se valorizzato, la nota nasce già agganciata a questo progetto (tab Note della scheda progetto).
   * A differenza di `fixedClientId` non nasconde alcuna riga: il progetto non è mutuamente
   * esclusivo con cartella/cliente, non serve un picker visibile in questo contesto. */
  fixedProjectId?: string;
  users?: { id: string; name: string }[];
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp! : internalOpen;
  const setOpen = controlled ? onOpenChangeProp! : setInternalOpen;

  const isKnowledge = kind === "KNOWLEDGE";
  // Ogni nota nasce pubblica (il service fa lo stesso quando `isPublic` non
  // è esplicito): il picker deve mostrare lo stato vero, non "privata".
  const defaultVisibility: VisibilityValue = {
    isPublic: true,
    allowedViewerIds: [],
  };
  const labels = isKnowledge
    ? { title: "Nuova voce", submit: "Crea voce", pending: "Creazione…" }
    : { title: "Nuova nota", submit: "Crea nota", pending: "Creazione…" };

  const [noteType, setNoteType] = useState<NoteTypeChoice>("TEXT");
  const [title, setTitle] = useState("");
  const [folderId, setFolderId] = useState(defaultFolderId ?? "");
  const [clientId, setClientId] = useState(fixedClientId ?? "");
  const [visibility, setVisibility] = useState<VisibilityValue>(defaultVisibility);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useFormAction(createNoteAction, {} as NoteState);
  useActionToast(state);

  function resetForm() {
    formRef.current?.reset();
    setTitle("");
    setNoteType("TEXT");
    setFolderId(defaultFolderId ?? "");
    setClientId(fixedClientId ?? "");
    setVisibility(defaultVisibility);
  }

  const router = useRouter();
  // Il contenuto si scrive nell'editor della nota, non qui: appena creata la
  // nota si apre (testo, canvas o foglio che sia).
  useActionSuccess(state, () => {
    setOpen(false);
    resetForm();
    if (state.noteId) router.push(noteHref(state.noteId));
  });

  useEffect(() => {
    if (open) {
      setFolderId(defaultFolderId ?? "");
      setClientId(fixedClientId ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // La nota nasce già agganciata a un cliente (`fixedClientId`, es. tab Note
  // della scheda cliente): niente picker Cartella/Cliente, sono mutuamente
  // esclusivi e la destinazione è già decisa dal contesto.
  const { readOnly, reason: readOnlyReason } = useReadOnly();
  const showFolderRow = !fixedClientId;
  const showClientRow = !fixedClientId;

  return (
    <>
      {!controlled ? (
        <span
          onClick={() => {
            if (!readOnly) setOpen(true);
          }}
          role="presentation"
          title={readOnly ? readOnlyReason : undefined}
          className={readOnly ? "cursor-not-allowed opacity-50" : undefined}
        >
          {trigger ?? (
            <button
              type="button"
              disabled={readOnly}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              {labels.title}
            </button>
          )}
        </span>
      ) : null}

      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={labels.title}
        titleHidden
        headerExtra={
          <Tabs value={noteType} onValueChange={(v) => setNoteType(v as NoteTypeChoice)}>
            <TabsList>
              <TabsTrigger value="TEXT">
                <Type className="mr-1.5 size-3.5" />
                Testo
              </TabsTrigger>
              <TabsTrigger value="CANVAS">
                <PenTool className="mr-1.5 size-3.5" />
                Canvas
              </TabsTrigger>
              <TabsTrigger value="SHEET">
                <Table2 className="mr-1.5 size-3.5" />
                Foglio
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
        footer={
          <ModalFormFooter
            formId="note-create-form"
            submitLabel={labels.submit}
            pendingLabel={labels.pending}
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id="note-create-form" ref={formRef} action={action} className="space-y-4">
          <input type="hidden" name="type" value={noteType} />
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="folderId" value={folderId} />
          <input type="hidden" name="clientId" value={clientId} />
          <input type="hidden" name="projectId" value={fixedProjectId ?? ""} />
          <input type="hidden" name="isPublic" value={visibility.isPublic ? "true" : "false"} />
          {visibility.allowedViewerIds.map((id) => (
            <input key={id} type="hidden" name="allowedViewerIds" value={id} />
          ))}

          <TitleField
            idPrefix="nc"
            variant="bare"
            title={title}
            onTitleChange={setTitle}
            placeholder="Aggiungi titolo…"
          />

          {showFolderRow ? (
            <QuickRow icon={Folder}>
              <FolderPicker
                folderId={folderId}
                onFolderIdChange={(id) => {
                  setFolderId(id);
                  // Cartella e cliente sono mutuamente esclusivi (v. createNoteSchema):
                  // scegliere una cartella scollega il cliente già selezionato.
                  if (id) setClientId("");
                }}
                folders={folders}
              />
            </QuickRow>
          ) : null}

          {showClientRow ? (
            <QuickRow icon={Building2}>
              <div className="relative">
                {clientId ? (
                  <span
                    aria-hidden
                    className={cn(
                      "pointer-events-none absolute top-1/2 left-2 z-10 size-2 -translate-y-1/2 rounded-full",
                      EVENT_SOLID_CLASS[eventTone(clientId)],
                    )}
                  />
                ) : null}
                <Combobox
                  value={clientId}
                  onValueChange={(v) => {
                    setClientId(v);
                    if (v) setFolderId("");
                  }}
                  options={[
                    { value: "", label: "+ Collega a un cliente" },
                    ...clients.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                  placeholder="+ Collega a un cliente"
                  searchPlaceholder="Cerca cliente…"
                  aria-label="Cliente"
                  className={cn(
                    "-mx-2 w-[calc(100%+1rem)] border-0 px-2 text-sm shadow-none transition-colors hover:bg-muted",
                    clientId ? "pl-7" : undefined,
                    !clientId && "border-dashed text-muted-foreground",
                  )}
                />
              </div>
            </QuickRow>
          ) : null}

          <QuickRow icon={Lock}>
            <VisibilityPicker
              value={visibility}
              users={users}
              canEdit
              onChange={setVisibility}
            />
          </QuickRow>

          {/* Segnaposto del contenuto: la nota nasce vuota. Per il foglio il
              service crea righe e colonne; il canvas parte da una scena vuota. */}
          <input type="hidden" name="content" value={noteType === "CANVAS" ? "[]" : noteType === "SHEET" ? "{}" : ""} />
        </form>
      </ResponsiveModal>
    </>
  );
}
