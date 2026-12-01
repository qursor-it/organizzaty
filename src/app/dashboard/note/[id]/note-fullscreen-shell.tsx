"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, Link2, Loader2, PanelRight } from "lucide-react";
import { BreadcrumbSegment } from "@/app/dashboard/_components/breadcrumb-segment";
import type { CollabSession } from "@/components/editor/collab-session";
import { CollabSyncLabel } from "@/components/editor/collab-sync-label";
import { EditorPresenceCluster } from "@/components/editor/collab-presence";
import { registerPendingSave } from "@/lib/pending-saves";
import { cn } from "@/lib/utils";
import { updateNoteAction, type NoteState } from "../actions";
import { NoteCardMenu } from "../note-card-menu";
import { folderPathLabel } from "../note-folder-tree";
import { pushRecentNote } from "../recent-notes";
import { NoteDetailsPanel } from "./note-details-panel";
import type { NoteEditorSharedProps } from "./note-editor-types";
import { useNoteProjectBreadcrumb } from "./use-note-project-breadcrumb";
import { TONE_TEXT_CLASS } from "@/lib/status-badge";

const TITLE_SAVE_DEBOUNCE_MS = 800;

/**
 * Guscio delle note a tutto schermo con un contenuto non testuale (canvas,
 * foglio): barra in alto con percorso, titolo rinominabile, presenza e stato
 * della sincronizzazione, pannello Dettagli e kebab. Il corpo (l'editor
 * vero) lo dà la pagina del tipo di nota.
 */
export function NoteFullscreenShell(
  props: NoteEditorSharedProps & {
    session: CollabSession;
    untitledLabel: string;
    bodyClassName?: string;
    children: () => ReactNode;
  },
) {
  const { session, untitledLabel, bodyClassName, children, ...shared } = props;
  const { note, folders, projects, links, canEdit, actorId } = shared;
  const router = useRouter();
  const projectBreadcrumb = useNoteProjectBreadcrumb(note, projects, links);

  const [title, setTitle] = useState(note.title ?? "");
  // V. note-editor-page.tsx: risincronizza `title` da `note.title` solo se
  // l'utente non ha una modifica locale non ancora salvata, altrimenti una
  // rinomina fatta dal kebab della stessa pagina verrebbe disfatta dal
  // prossimo autosave/Ctrl+S del titolo (che rispedirebbe lo stato stantio).
  const lastSeenTitleRef = useRef(note.title ?? "");
  useEffect(() => {
    const incoming = note.title ?? "";
    setTitle((current) => (current === lastSeenTitleRef.current ? incoming : current));
    lastSeenTitleRef.current = incoming;
  }, [note.title]);
  const [editingTitle, setEditingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    try {
      setDetailsOpen(window.localStorage.getItem("note:editor:details-open") === "1");
    } catch {
      // localStorage non disponibile: pannello chiuso di default, non bloccante.
    }
  }, []);

  function toggleDetails() {
    setDetailsOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("note:editor:details-open", next ? "1" : "0");
      } catch {
        // non bloccante.
      }
      return next;
    });
  }

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const latestRef = useRef({ noteId: note.id, title });
  useEffect(() => {
    latestRef.current = { noteId: note.id, title };
  });

  useEffect(() => {
    pushRecentNote(actorId, { id: note.id, title: note.title ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  useEffect(
    () => () => {
      isMountedRef.current = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    [],
  );

  // Salvataggio del titolo in volo, per chi chiude l'app (v. sotto).
  const titleSavingRef = useRef<Promise<void> | null>(null);

  function executeSave(): Promise<void> {
    const v = latestRef.current;
    const fd = new FormData();
    fd.set("id", v.noteId);
    fd.set("title", v.title);
    const saving = updateNoteAction({} as NoteState, fd)
      .then((result) => {
        if (isMountedRef.current && !result.success) toast.error(result.error ?? "Errore di salvataggio");
      })
      .catch(() => {
        if (isMountedRef.current) toast.error("Errore di salvataggio");
      })
      .finally(() => {
        if (titleSavingRef.current === saving) titleSavingRef.current = null;
      });
    titleSavingRef.current = saving;
    return saving;
  }

  function scheduleSave() {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void executeSave();
    }, TITLE_SAVE_DEBOUNCE_MS);
  }

  // Chiudendo la pagina mentre si rinomina (src/lib/pending-saves.ts): il titolo
  // in attesa della pausa parte subito, quello in volo si aspetta.
  useEffect(
    () =>
      registerPendingSave(async () => {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
          await executeSave();
        } else if (titleSavingRef.current) {
          await titleSavingRef.current;
        }
      }),
    [],
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void executeSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function commitTitle() {
    setEditingTitle(false);
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    void executeSave();
  }

  function copyLink() {
    void navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  }

  const isCollab = session.mode === "collab" && session.provider && session.user;
  const isLoading = session.mode === "loading" || (!session.provider && session.mode !== "fallback");

  // V. note-editor-page.tsx: `folders` è già filtrato a quelle visibili, una
  // cartella non (più) visibile manderebbe "Torna alle note" su un NotFound.
  const folderVisible = note.folderId ? folders.some((f) => f.id === note.folderId) : false;
  const backHref =
    note.folderId && folderVisible
      ? `/dashboard/note?folder=${note.folderId}`
      : note.clientId
        ? `/dashboard/note?client=${note.clientId}`
        : "/dashboard/note";

  const pathLabel = note.folderId ? folderPathLabel(folders, note.folderId) : shared.clientName ?? null;

  return (
    // `data-full-width`: l'editor usa tutta la larghezza, senza il max-w
    // delle pagine (vedi dashboard/layout.tsx).
    <div
      data-full-width
      className="-m-4 flex h-[calc(100dvh-4rem)] min-h-0 flex-col md:-m-6 md:h-[calc(100dvh-3rem)]"
    >
      {/* ── Top bar ── */}
      <div className="flex h-[46px] shrink-0 items-center gap-2 border-b px-3.5 text-sm">
        <Link
          href={backHref}
          aria-label="Torna alle note"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
        </Link>

        <div className="flex min-w-0 flex-1 items-center gap-1">
          {/* Sotto `sm` il prefisso sparisce del tutto invece di accorciarsi
              (v. note-editor-page.tsx per lo stesso trattamento sulla nota TEXT,
              incluso il breadcrumb navigabile). */}
          <Link
            href="/dashboard/note"
            className="hidden shrink-0 text-muted-foreground transition-colors hover:text-foreground hover:underline sm:inline"
          >
            Note
          </Link>
          {pathLabel ? (
            <>
              <span className="hidden shrink-0 text-muted-foreground sm:inline"> / </span>
              <Link
                href={backHref}
                className="hidden shrink-0 truncate text-muted-foreground transition-colors hover:text-foreground hover:underline sm:inline"
              >
                {pathLabel}
              </Link>
            </>
          ) : null}
          <span className="hidden shrink-0 text-muted-foreground sm:inline"> / </span>
          {/* PROGETTO — v. note-editor-page.tsx: stesso chip riassegnabile,
              collegamento facoltativo indipendente da cartella/cliente. */}
          <span className="hidden shrink-0 sm:inline-block">
            <BreadcrumbSegment
              value={projectBreadcrumb.currentProject}
              label="progetto"
              placeholder="progetto"
              options={projectBreadcrumb.projectOptions}
              href={
                projectBreadcrumb.currentProject
                  ? `/dashboard/progetti/${projectBreadcrumb.currentProject.id}`
                  : undefined
              }
              searchPlaceholder="Cerca progetto…"
              onSelect={projectBreadcrumb.handleProjectChange}
            />
          </span>
          <span className="hidden shrink-0 text-muted-foreground sm:inline"> / </span>
          {editingTitle ? (
            <input
              ref={titleInputRef}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                scheduleSave();
              }}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") {
                  setTitle(note.title ?? "");
                  setEditingTitle(false);
                }
              }}
              className="h-6 min-w-0 flex-1 truncate rounded border-none bg-muted/50 px-1.5 text-sm font-medium outline-none ring-1 ring-ring/30 focus:ring-ring"
              autoFocus
            />
          ) : (
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                setEditingTitle(true);
                requestAnimationFrame(() => titleInputRef.current?.select());
              }}
              className="min-w-0 truncate rounded px-1 font-medium transition-colors hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-transparent"
              title={canEdit ? "Clicca per rinominare" : undefined}
            >
              {title || untitledLabel}
            </button>
          )}
        </div>

        {isCollab ? (
          <div className="flex items-center gap-2">
            {/* Sotto `sm` sparisce del tutto (come PresenceAvatars nella nota
                TEXT): CollabSyncLabel resta ma si riduce a un pallino. */}
            <div className="hidden sm:flex">
              <EditorPresenceCluster provider={session.provider!} />
            </div>
            <CollabSyncLabel session={session} />
          </div>
        ) : null}
        {session.mode === "fallback" ? <span className="text-xs text-muted-foreground">· offline</span> : null}

        {/* Sotto `sm` sparisce del tutto: il kebab ha già "Copia link". */}
        <button
          type="button"
          onClick={copyLink}
          className="hidden shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:flex"
        >
          <Link2 className={cn("size-3.5", copiedLink && TONE_TEXT_CLASS.success)} />
          <span className="hidden sm:inline">{copiedLink ? "Copiato!" : "Copia link"}</span>
        </button>

        <button
          type="button"
          onClick={toggleDetails}
          aria-label="Dettagli"
          aria-pressed={detailsOpen}
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            detailsOpen && "bg-muted text-foreground",
          )}
        >
          <PanelRight className="size-4" />
        </button>

        <NoteCardMenu
          note={note}
          canEdit={canEdit}
          isAuthor={shared.isAuthor}
          users={shared.users}
          folders={folders}
          hideOpen
          openDuplicate
          onDeleted={() => router.push(backHref)}
        />
      </div>

      {/* ── Corpo ── */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className={cn("relative min-h-0 min-w-0 flex-1", bodyClassName)}>
          {isLoading ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            children()
          )}
        </div>

        <NoteDetailsPanel
          {...shared}
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          onDeleted={() => router.push(backHref)}
        />
      </div>
    </div>
  );
}
