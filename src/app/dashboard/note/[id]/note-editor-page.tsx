"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Editor } from "@tiptap/react";
import { ChevronLeft, Link2, Loader2, PanelRight } from "lucide-react";
import { BreadcrumbSegment } from "@/app/dashboard/_components/breadcrumb-segment";
import {
  useAutoSave,
  type AutoSaveStatus,
} from "@/app/dashboard/_components/use-auto-save";
import { CollabEditor } from "@/components/editor/collab-editor";
import { EditorToolbar } from "@/components/editor/editor-toolbar";
import type { ImageUploadConfig } from "@/components/editor/image-upload-plugin";
import { PresenceAvatars } from "@/components/editor/presence-avatars";
import { PresenceProvider } from "@/components/editor/presence-provider";
import { buildDocName } from "@/lib/collab/registry";
import { formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { EVENT_SOLID_CLASS, eventTone } from "../../calendario/event-tone";
import { updateNoteAction, type NoteState } from "../actions";
import { NoteCardMenu } from "../note-card-menu";
import { folderPathLabel } from "../note-folder-tree";
import { pushRecentNote } from "../recent-notes";
import { NoteDetailsPanel } from "./note-details-panel";
import { clearNoteDraft, keepNoteDraft, readNoteDraft } from "./note-draft";
import type { NoteEditorSharedProps } from "./note-editor-types";
import { useNoteProjectBreadcrumb } from "./use-note-project-breadcrumb";
import { TONE_TEXT_CLASS, TONE_FG_CLASS, TONE_DOT_CLASS } from "@/lib/status-badge";

const DETAILS_STORAGE_KEY = "note:editor:details-open";

function readStoredDetailsOpen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DETAILS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Stato di salvataggio nella top bar: su mobile lo spazio è troppo poco per il
 * testo completo (era una delle cause della sovrapposizione con il resto del
 * cluster a destra) — sotto `sm` resta solo l'icona/pallino, il testo compare
 * di nuovo da `sm` in su, identico a prima.
 */
function SaveIndicator({
  status,
  error,
  onRetry,
}: {
  status: AutoSaveStatus;
  error: string;
  onRetry: () => void;
}) {
  if (status === "idle") return null;
  if (status === "saving") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin sm:hidden" />
        <span className="hidden sm:inline">Salvataggio…</span>
      </span>
    );
  }
  if (status === "saved") {
    return (
      <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", TONE_FG_CLASS.success)}>
        <span className={cn("size-1.5 rounded-full", TONE_DOT_CLASS.success)} />
        <span className="hidden sm:inline">Salvato</span>
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-destructive">
      <span className="size-1.5 rounded-full bg-destructive sm:hidden" />
      <span className="hidden sm:inline">{error || "Errore"}</span>
      <button type="button" onClick={onRetry} className="underline hover:no-underline">
        Riprova
      </button>
    </span>
  );
}

/**
 * Editor a tutto schermo per le note TEXT (Fase 3): porta l'intera logica di
 * NoteEditDialog (CollabEditor Yjs/Hocuspocus + fallback offline, autosave del
 * titolo con debounce, Ctrl/Cmd+S, presenza, condivisione) su una
 * rotta dedicata `/dashboard/note/[id]`, con pannello Dettagli richiudibile al
 * posto della vecchia sidebar fissa.
 */
export function NoteEditorPage(props: NoteEditorSharedProps) {
  const { note, folders, projects, links, canEdit, clientName, actorId } = props;
  const router = useRouter();
  const projectBreadcrumb = useNoteProjectBreadcrumb(note, projects, links);

  // Bozza lasciata da una ricarica prima del salvataggio (note-draft.ts).
  const [draft] = useState(() => readNoteDraft(note.id));
  const [title, setTitle] = useState(draft?.title ?? note.title ?? "");
  // Ultimo titolo "visto" dal server (prop `note.title`): quando una rinomina
  // dal kebab della stessa pagina fa un router.refresh(), questo effetto
  // risincronizza l'input SOLO se non c'è una modifica locale non ancora
  // salvata — altrimenti l'autosave/Ctrl+S successivo rispedirebbe il valore
  // stantio in `title`, disfacendo silenziosamente la rinomina appena fatta.
  const lastSeenTitleRef = useRef(note.title ?? "");
  useEffect(() => {
    const incoming = note.title ?? "";
    setTitle((current) => (current === lastSeenTitleRef.current ? incoming : current));
    lastSeenTitleRef.current = incoming;
  }, [note.title]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => setDetailsOpen(readStoredDetailsOpen()), []);

  function toggleDetails() {
    setDetailsOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(DETAILS_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // localStorage non disponibile: la preferenza non persiste, non bloccante.
      }
      return next;
    });
  }

  // Editor TipTap sottostante, esposto dal CollabEditor "chromeless" così questa
  // pagina può renderizzare la propria toolbar sticky (v. collab-editor.tsx).
  const [editorInst, setEditorInst] = useState<Editor | null>(null);

  // HTML corrente dell'editor di fallback (WS giù); null = mai toccato — stesso
  // pattern di NoteEditDialog.
  const fallbackContentRef = useRef<string | null>(draft?.content ?? null);

  const latestRef = useRef({ noteId: note.id, title });
  useEffect(() => {
    latestRef.current = { noteId: note.id, title };
  });

  useEffect(() => {
    pushRecentNote(actorId, { id: note.id, title: note.title ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  // Una modifica (titolo o testo del ripiego) non ancora partita: uscendo dalla
  // pagina o ricaricando prima della pausa si salva lo stesso, v. sotto.
  const pendingRef = useRef(false);
  const autoSave = useAutoSave(async () => {
    pendingRef.current = false;
    const v = latestRef.current;
    const fd = new FormData();
    fd.set("id", v.noteId);
    fd.set("title", v.title);
    if (fallbackContentRef.current !== null) {
      fd.set("content", fallbackContentRef.current);
    }
    const result = await updateNoteAction({} as NoteState, fd);
    if (result.success) clearNoteDraft(v.noteId);
    return { ok: Boolean(result.success), error: result.error };
  });
  const { saveNow, saveSoon, flush } = autoSave;

  function editSoon() {
    pendingRef.current = true;
    saveSoon();
  }

  // La bozza di una ricarica si salva come una modifica appena fatta.
  useEffect(() => {
    if (draft) editSoon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Uscendo dalla pagina (link interno) prima della pausa: come il canvas.
  useEffect(
    () => () => {
      if (pendingRef.current) void flush();
    },
    [flush],
  );

  // Ricarica o chiusura prima della pausa: l'azione del server non farebbe in
  // tempo. La bozza serve alla pagina ricaricata (note-draft.ts), la fetch
  // `keepalive` alla scheda chiusa (fino a 64 KB, il limite del browser). Il
  // testo solo se è quello del ripiego: col collab lo salva il sidecar.
  useEffect(() => {
    function onPageHide() {
      if (!pendingRef.current) return;
      pendingRef.current = false;
      const { noteId, title } = latestRef.current;
      const content = fallbackContentRef.current;
      keepNoteDraft(noteId, content === null ? { title } : { title, content });
      fetch(`/api/v1/notes/${noteId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(content === null ? { title } : { title, content }),
        keepalive: true,
      }).catch(() => {});
    }
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveNow]);

  function copyLink() {
    void navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  }

  // `folders` è già filtrato alle cartelle VISIBILI all'attore (v. page.tsx):
  // una nota può avere folderId valorizzato su una cartella non (più) visibile
  // — puntarci comunque manderebbe la freccia "Torna alle note" su un
  // NotFound (la board fa notFound() su una cartella sconosciuta).
  const folderVisible = note.folderId ? folders.some((f) => f.id === note.folderId) : false;
  // L'editor è kind-agnostico, ma il "torna indietro" no: una voce di
  // Knowledge Base è arrivata qui dalla board KB, non da quella Note (dove
  // peraltro non comparirebbe: le liste note filtrano kind="NOTE").
  const isKnowledge = note.kind === "KNOWLEDGE";
  const boardPath = isKnowledge ? "/dashboard/knowledge" : "/dashboard/note";
  const boardLabel = isKnowledge ? "Knowledge Base" : "Note";
  const backHref =
    note.folderId && folderVisible
      ? `${boardPath}?folder=${note.folderId}`
      : note.clientId
        ? `${boardPath}?client=${note.clientId}`
        : boardPath;

  const pathLabel = note.folderId ? folderPathLabel(folders, note.folderId) : clientName ?? null;
  const docName = buildDocName("note", note.id);
  const imageUpload: ImageUploadConfig | undefined = canEdit
    ? { entityType: "note", entityId: note.id, clientId: note.clientId ?? undefined }
    : undefined;

  return (
    <PresenceProvider>
      <div className="-m-4 flex h-[calc(100dvh-4rem)] min-h-0 flex-col md:-m-6 md:h-[calc(100dvh-3rem)]">
        {/* ── Top bar ── */}
        <div className="flex h-[46px] shrink-0 items-center gap-2 border-b px-3.5 text-sm">
          <Link
            href={backHref}
            aria-label={isKnowledge ? "Torna alla knowledge base" : "Torna alle note"}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </Link>

          <div className="flex min-w-0 flex-1 items-center gap-1">
            {/* Sotto `sm` lo spazio basta a malapena per il titolo: il
                prefisso breadcrumb sparisce del tutto invece di accorciarsi
                (era `shrink-0` sul titolo a non lasciargli spazio, causando
                la sovrapposizione col cluster a destra). Navigabile: "Note"
                porta alla board, il segmento cartella/cliente a `backHref`
                (già calcolato sopra per la freccia indietro). */}
            <Link
              href={boardPath}
              className="hidden shrink-0 text-muted-foreground transition-colors hover:text-foreground hover:underline sm:inline"
            >
              {boardLabel}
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
            {/* PROGETTO — collegamento facoltativo, indipendente da
                cartella/cliente (non mutuamente esclusivo, v.
                note-details-panel.tsx): chip riassegnabile senza dover aprire
                il pannello Dettagli. */}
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
            <span className="min-w-0 truncate font-medium">
              {title || "Nota senza titolo"}
            </span>
          </div>


          <SaveIndicator status={autoSave.status} error={autoSave.error} onRetry={saveNow} />

          <PresenceAvatars docName={docName} max={3} className="hidden sm:flex" />

          {/* Sotto `sm` sparisce del tutto: il kebab ha già "Copia link" (v.
              NoteCardMenu), niente bisogno di duplicarlo in una barra già stretta. */}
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
            isAuthor={props.isAuthor}
            users={props.users}
            folders={folders}
            hideOpen
            openDuplicate
            onDeleted={() => router.push(backHref)}
          />
        </div>

        {/* ── Corpo ── */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[760px] px-6 pt-8 pb-20 sm:px-10">
              <input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  editSoon();
                }}
                aria-label="Titolo"
                placeholder="Titolo nota"
                disabled={!canEdit}
                className="mb-1.5 w-full border-0 bg-transparent text-3xl font-bold leading-tight outline-none placeholder:text-muted-foreground/50"
              />

              <div className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                {note.clientId && clientName ? (
                  <>
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        EVENT_SOLID_CLASS[eventTone(note.clientId)],
                      )}
                    />
                    <span>{clientName}</span>
                    <span>·</span>
                  </>
                ) : null}
                <span>
                  Aggiornata il{" "}
                  {formatRome(new Date(note.updatedAt), {
                    day: "2-digit",
                    month: "long",
                    year: "numeric",
                  })}
                </span>
              </div>

              {editorInst ? (
                <div className="sticky top-0 z-10 -mx-6 mb-3.5 border-b bg-background/90 px-6 backdrop-blur-sm sm:-mx-10 sm:px-10">
                  <EditorToolbar editor={canEdit ? editorInst : null} imageUpload={imageUpload} />
                </div>
              ) : null}

              <CollabEditor
                key={note.id}
                docName={docName}
                editable={canEdit}
                chromeless
                onEditorReady={setEditorInst}
                imageUpload={imageUpload}
                placeholder="Scrivi una nota…"
                slashHint
                blockHandle
                fallbackValue={draft?.content ?? note.content}
                fallbackName="content"
                editorClassName="[&_.ProseMirror]:min-h-[50vh] [&_.ProseMirror]:text-base [&_.ProseMirror]:leading-relaxed"
                onFallbackChange={(html) => {
                  fallbackContentRef.current = html;
                  editSoon();
                }}
              />
            </div>
          </div>

          <NoteDetailsPanel
            {...props}
            open={detailsOpen}
            onOpenChange={setDetailsOpen}
            onDeleted={() => router.push(backHref)}
          />
        </div>
      </div>
    </PresenceProvider>
  );
}
