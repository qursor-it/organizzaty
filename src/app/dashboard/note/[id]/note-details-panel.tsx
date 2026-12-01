"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ChevronDown,
  FileText,
  FolderKanban,
  ListTodo,
  Receipt,
  Target,
  Trash2,
} from "lucide-react";
import { AttachmentSection } from "../../_components/attachment-section";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Combobox } from "@/components/ui/combobox";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import {
  assignNoteClientAction,
  assignNoteProjectAction,
  deleteNoteAction,
  moveNoteToFolderAction,
  setNoteVisibilityAction,
  unlinkNoteProjectAction,
  type NoteState,
} from "../actions";
import { folderPathLabel } from "../note-folder-tree";
import { MoveNoteModal } from "../note-card-menu";
import { VisibilityPicker, type VisibilityValue } from "../visibility-picker";
import type { NoteEditorSharedProps, NoteLinkView } from "./note-editor-types";

const LINK_ICON: Record<NoteLinkView["type"], React.ComponentType<{ className?: string }>> = {
  project: FolderKanban,
  task: ListTodo,
  lead: Target,
  quote: FileText,
  invoice: Receipt,
};

const LINK_TYPE_LABEL: Record<NoteLinkView["type"], string> = {
  project: "Progetto",
  task: "Task",
  lead: "Lead",
  quote: "Preventivo",
  invoice: "Fattura",
};

/** Etichetta "GRUPPO" uppercase del pannello Dettagli. */
function DetailLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </p>
  );
}

function DetailSection({ children }: { children: React.ReactNode }) {
  return <div className="space-y-1.5 border-b pb-3.5 last:border-b-0 last:pb-0">{children}</div>;
}

const sidebarSelectTrigger =
  "h-8 w-full border-0 bg-transparent px-2 text-sm shadow-none focus:ring-0 focus-visible:ring-0";

/**
 * Contenuto del pannello Dettagli dell'editor a tutto schermo (Fase 3): stessi
 * controlli della vecchia sidebar di NoteEditDialog (cliente, visibilità,
 * elimina) più le sezioni nuove Cartella/Collegamenti/Info. Condiviso tra rail
 * desktop e bottom sheet mobile (v. NoteDetailsPanel sotto).
 */
function NoteDetailsContent({
  note,
  folders,
  clients,
  projects,
  users,
  links,
  attachments,
  maxUploadBytes,
  canEdit,
  isAuthor,
  authorName,
  onDeleted,
}: NoteEditorSharedProps & { onDeleted: () => void }) {
  const router = useRouter();

  const [clientId, setClientId] = useState(note.clientId ?? "");
  const [clientPending, startClientTransition] = useTransition();
  useEffect(() => setClientId(note.clientId ?? ""), [note.clientId]);

  const [projectId, setProjectId] = useState(note.projectId ?? "");
  const [projectPending, startProjectTransition] = useTransition();
  useEffect(() => setProjectId(note.projectId ?? ""), [note.projectId]);

  const [visibility, setVisibility] = useState<VisibilityValue>({
    isPublic: note.isPublic,
    allowedViewerIds: note.allowedViewerIds,
  });
  useEffect(
    () => setVisibility({ isPublic: note.isPublic, allowedViewerIds: note.allowedViewerIds }),
    [note.isPublic, note.allowedViewerIds],
  );
  const [visPending, startVisTransition] = useTransition();

  const [moveOpen, setMoveOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, startDelete] = useTransition();

  // Il picker "Progetto" mostra solo i progetti del cliente selezionato (più
  // l'eventuale progetto già assegnato, anche se di un altro cliente — non
  // va fatto sparire dalla select solo perché non coincide più col cliente:
  // v. stesso pattern in task-breadcrumb.tsx/task-detail.tsx).
  const projectOptions = projects.filter(
    (p) => p.clientId === clientId || p.id === projectId,
  );

  function handleClientChange(value: string) {
    const prev = clientId;
    setClientId(value);
    startClientTransition(async () => {
      const res = value
        ? await assignNoteClientAction(note.id, value)
        : await moveNoteToFolderAction(note.id, null);
      if (!res.ok) {
        setClientId(prev);
        toast.error(res.error);
        return;
      }
      toast.success(value ? "Nota assegnata al cliente" : "Nota tolta dal cliente");
      router.refresh();
    });
  }

  function handleProjectChange(value: string) {
    const prev = projectId;
    setProjectId(value);
    startProjectTransition(async () => {
      const res = value
        ? await assignNoteProjectAction(note.id, value)
        : await unlinkNoteProjectAction(note.id);
      if (!res.ok) {
        setProjectId(prev);
        toast.error(res.error);
        return;
      }
      toast.success(value ? "Nota assegnata al progetto" : "Nota tolta dal progetto");
      router.refresh();
    });
  }

  function handleVisibilityChange(next: VisibilityValue) {
    const prev = visibility;
    setVisibility(next);
    startVisTransition(async () => {
      const res = await setNoteVisibilityAction(note.id, next.isPublic, next.allowedViewerIds);
      if (!res.ok) {
        setVisibility(prev);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  // `folders` è già filtrato alle cartelle visibili all'attore (v. page.tsx):
  // `folderPathLabel` torna null sia per "nessuna cartella" sia per "cartella
  // impostata ma non visibile" — vanno distinti, altrimenti la seconda
  // mostrerebbe la stessa etichetta "Nessuna cartella", sbagliata.
  const folderLabel = note.folderId
    ? (folderPathLabel(folders, note.folderId) ?? "Cartella riservata")
    : "Nessuna cartella";

  return (
    <div className="flex flex-col gap-3.5 text-sm">
      {/* CLIENTE — riassegnazione aperta a chiunque possa vedere la nota, come
          già in NoteEditDialog (non è un'azione "sui contenuti" della nota). */}
      <DetailSection>
        <DetailLabel>Cliente</DetailLabel>
        <Combobox
          value={clientId}
          onValueChange={handleClientChange}
          disabled={clientPending}
          options={[
            { value: "", label: "Nessuno" },
            ...clients.map((c) => ({ value: c.id, label: c.name })),
          ]}
          placeholder="Nessuno"
          searchPlaceholder="Cerca cliente…"
          className={sidebarSelectTrigger}
        />
      </DetailSection>

      {/* PROGETTO — non mutuamente esclusivo con cliente/cartella (a
          differenza di questi tra loro): una nota può avere insieme un
          progetto e un cliente. */}
      <DetailSection>
        <DetailLabel>Progetto</DetailLabel>
        <Combobox
          value={projectId}
          onValueChange={handleProjectChange}
          disabled={projectPending}
          options={[
            { value: "", label: "Nessuno" },
            ...projectOptions.map((p) => ({ value: p.id, label: p.name })),
          ]}
          placeholder="Nessuno"
          searchPlaceholder="Cerca progetto…"
          className={sidebarSelectTrigger}
        />
      </DetailSection>

      {/* VISIBILITÀ — solo il creatore la cambia. */}
      <DetailSection>
        <DetailLabel>Visibilità</DetailLabel>
        <VisibilityPicker
          value={visibility}
          users={users.filter((u) => u.id !== note.authorId)}
          canEdit={isAuthor}
          onChange={handleVisibilityChange}
          disabled={visPending}
        />
      </DetailSection>

      {/* CARTELLA — chip che apre lo stesso flusso "Sposta in cartella…" del
          kebab; `folders` è l'albero della sezione della nota (v. page.tsx). */}
      <DetailSection>
        <DetailLabel>Cartella</DetailLabel>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setMoveOpen(true)}
            className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
          >
            <span className="min-w-0 flex-1 truncate">{folderLabel}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ) : (
          <p className="truncate px-2 py-1.5 text-sm text-muted-foreground">{folderLabel}</p>
        )}
        <MoveNoteModal
          note={note}
          folders={folders}
          open={moveOpen}
          onOpenChange={setMoveOpen}
          onDone={() => router.refresh()}
        />
      </DetailSection>

      {/* COLLEGAMENTI — sola lettura, sezione nascosta se non ce ne sono. */}
      {links.length > 0 ? (
        <DetailSection>
          <DetailLabel>Collegamenti</DetailLabel>
          <div className="flex flex-col gap-0.5">
            {links.map((link) => {
              const Icon = LINK_ICON[link.type];
              return (
                <Link
                  key={`${link.type}-${link.href}`}
                  href={link.href}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted"
                >
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {LINK_TYPE_LABEL[link.type]} · {link.label}
                  </span>
                </Link>
              );
            })}
          </div>
        </DetailSection>
      ) : null}

      {/* ALLEGATI */}
      <DetailSection>
        <DetailLabel>Allegati</DetailLabel>
        <AttachmentSection
          entityType="note"
          entityId={note.id}
          attachments={attachments}
          canUpload={canEdit}
          canDelete={canEdit}
          maxUploadBytes={maxUploadBytes}
        />
      </DetailSection>

      {/* INFO */}
      <DetailSection>
        <DetailLabel>Info</DetailLabel>
        <div className="flex items-center justify-between gap-2 py-0.5">
          <span className="text-muted-foreground">Creata</span>
          <span className="truncate">
            {formatRome(new Date(note.createdAt), { day: "2-digit", month: "short" })}
            {authorName ? ` · ${authorName}` : null}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 py-0.5">
          <span className="text-muted-foreground">Aggiornata</span>
          <span className="truncate">
            {formatRome(new Date(note.updatedAt), { day: "2-digit", month: "short" })}
          </span>
        </div>
      </DetailSection>

      {canEdit ? (
        <DetailSection>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className={cn(
              "-mx-2 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10",
            )}
          >
            <Trash2 className="size-3.5" />
            Elimina nota
          </button>
        </DetailSection>
      ) : null}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Eliminare «{note.title || "Nota senza titolo"}»?
            </AlertDialogTitle>
            <AlertDialogDescription>
              La nota verrà spostata nel cestino. Potrai ripristinarla da lì finché non svuoti
              il cestino.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                const fd = new FormData();
                fd.set("id", note.id);
                startDelete(async () => {
                  try {
                    const result = await deleteNoteAction({} as NoteState, fd);
                    if (result.error) throw new Error(result.error);
                    toast.success("Nota eliminata");
                    setConfirmDelete(false);
                    onDeleted();
                  } catch {
                    toast.error("Impossibile eliminare la nota");
                  }
                });
              }}
            >
              {deleting ? "Eliminazione…" : "Elimina"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Pannello Dettagli dell'editor a tutto schermo: rail laterale (~300px,
 * richiudibile) su desktop, bottom sheet (ResponsiveModal) su mobile — stesso
 * contenuto in entrambi i casi.
 */
export function NoteDetailsPanel({
  open,
  onOpenChange,
  onDeleted,
  ...content
}: NoteEditorSharedProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <ResponsiveModal
        open={open}
        onOpenChange={onOpenChange}
        title="Dettagli"
        description="Cliente, visibilità, cartella e collegamenti della nota."
        footer={undefined}
      >
        <NoteDetailsContent {...content} onDeleted={onDeleted} />
      </ResponsiveModal>
    );
  }

  if (!open) return null;

  return (
    <aside className="flex w-[300px] shrink-0 flex-col overflow-y-auto border-l px-4 py-4">
      <NoteDetailsContent {...content} onDeleted={onDeleted} />
    </aside>
  );
}
