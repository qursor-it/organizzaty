"use client";

import { useReadOnly } from "@/components/read-only/read-only-context";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownUp,
  Check,
  ChevronRight,
  LayoutGrid,
  List,
  Pin,
  FolderTree,
  Plus,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { PresenceProvider } from "@/components/editor/presence-provider";
import { initials } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData, NoteKind, NoteSort } from "@/modules/notes/note.types";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { reorderNotesAction } from "./actions";
import type { BoardLocation } from "./note-location";
import { NoteCard } from "./note-card";
import { NoteCreateDialog } from "./note-create-dialog";
import { canEditNoteClient } from "./note-utils";
import { NoteQuickView } from "./note-quick-view";
import { NoteTreePanel } from "./note-tree-panel";
import { parentFolderName } from "./note-folder-tree";
import { RecentNotes } from "./recent-notes";
import { PaginationNav } from "../_components/pagination-nav";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

const VIEW_STORAGE_KEY = "note:board:view";
const MOUSE_DRAG_THRESHOLD = 6;
const LONG_PRESS_MS = 250;
const TOUCH_SCROLL_CANCEL = 10;

const SORT_OPTIONS: { value: NoteSort; label: string }[] = [
  { value: "updated", label: "Aggiornata di recente" },
  { value: "created", label: "Creata" },
  { value: "title", label: "Titolo" },
  { value: "manual", label: "Manuale" },
];

/**
 * Nomenclatura della board, per sezione. La board è una sola (stessa griglia,
 * stesse card, stesso ordinamento) ma le due sezioni non parlano della stessa
 * cosa: qui il lessico, non un secondo componente fotocopia.
 */
interface BoardLabels {
  /** Singolare, femminile: "nota" / "voce" (i messaggi vuoti ci concordano). */
  itemOne: string;
  itemMany: string;
  create: string;
  allTitle: string;
  /** Titolo del drawer mobile dell'albero. */
  treeTitle: string;
}

const LABELS: Record<NoteKind, BoardLabels> = {
  NOTE: {
    itemOne: "nota",
    itemMany: "note",
    create: "Nuova nota",
    allTitle: "Tutte le note",
    treeTitle: "Note",
  },
  KNOWLEDGE: {
    itemOne: "voce",
    itemMany: "voci",
    create: "Nuova voce",
    allTitle: "Knowledge Base",
    treeTitle: "Knowledge Base",
  },
};

function countLabel(n: number, labels: BoardLabels): string {
  return `${n} ${n === 1 ? labels.itemOne : labels.itemMany}`;
}

function locationTitle(
  location: BoardLocation,
  folders: NoteFolderData[],
  labels: BoardLabels,
): string {
  switch (location.type) {
    case "all":
      return labels.allTitle;
    case "recent":
      return "Aperte di recente";
    case "clients-index":
      return "Clienti";
    case "client":
      return location.clientName;
    case "folder":
      return folders.find((f) => f.id === location.folderId)?.name ?? "Cartella";
  }
}

function locationSubtitle(
  location: BoardLocation,
  count: number,
  folders: NoteFolderData[],
  labels: BoardLabels,
): string | null {
  if (location.type === "folder") {
    const folder = folders.find((f) => f.id === location.folderId);
    const parts = [countLabel(count, labels)];
    const parent = folder ? parentFolderName(folders, folder.id) : null;
    if (parent) parts.push(`dentro ${parent}`);
    if (folder) parts.push(folder.isPublic ? "condivisa con il team" : "privata");
    return parts.join(" · ");
  }
  if (location.type === "client" || location.type === "all") {
    return countLabel(count, labels);
  }
  return null;
}

/**
 * Indice di drop dentro la lista riordinabile (sezione "Altre", mai "Fissate"
 * — v. `data-notes-reorder` sui due contenitori `others.map(renderNote)`):
 * esclude la card trascinata stessa, che resta nel DOM (solo opacity-40)
 * finché il drag è in corso e altrimenti falserebbe l'indice di uno in giù.
 */
function dropIndexAt(y: number, draggedId: string): number {
  const cards = [...document.querySelectorAll("[data-notes-reorder] [data-note-id]")].filter(
    (card) => card.getAttribute("data-note-id") !== draggedId,
  );
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) return cards.indexOf(card);
  }
  return cards.length;
}

function readStoredView(): "grid" | "list" | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return v === "grid" || v === "list" ? v : null;
  } catch {
    return null;
  }
}

export function NoteBoard({
  location,
  kind = "NOTE",
  basePath = "/dashboard/note",
  allFolders,
  clientTiles = [],
  allClients,
  initialNotes,
  clientNameById,
  userNames,
  users,
  actorId,
  isPrivileged,
  sort,
  q,
  folderCounts = {},
  clientCounts = {},
  totalNotes = 0,
  trashCount = 0,
  notesTotal,
  notesPage = 1,
  notesPageSize = 100,
}: {
  location: BoardLocation;
  /**
   * Sezione mostrata: board Note (default) o Knowledge Base. Stessa board,
   * stesso albero laterale (cartelle della sezione, clienti, cestino): cambiano
   * il lessico, le rotte (`basePath`) e il `kind` di note e cartelle create.
   */
  kind?: NoteKind;
  /** Rotta della board (link di navigazione e `?sort=`/`?q=`/`?client=`). */
  basePath?: string;
  /** Cartelle visibili della sezione `kind` (albero laterale + picker "Cartella"/"Sposta in cartella…"). */
  allFolders: NoteFolderData[];
  /** Tile della vista "Tutti i clienti". */
  clientTiles?: { id: string; name: string }[];
  allClients: { id: string; name: string }[];
  initialNotes: NoteData[];
  clientNameById: Record<string, string>;
  userNames: Record<string, string>;
  users: { id: string; name: string }[];
  actorId: string;
  isPrivileged: boolean;
  sort: NoteSort;
  q: string;
  /** Conteggi dell'albero laterale e della vista clienti. */
  folderCounts?: Record<string, number>;
  clientCounts?: Record<string, number>;
  totalNotes?: number;
  trashCount?: number;
  /** Totale reale delle note per la query corrente (viste "all"/"client",
   * paginate — v. listNotes). Assente/omesso per le altre viste. */
  notesTotal?: number;
  notesPage?: number;
  notesPageSize?: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMobile = useIsMobile();

  const labels = LABELS[kind];

  const [notes, setNotes] = useState(initialNotes);
  useEffect(() => setNotes(initialNotes), [initialNotes]);

  const [view, setViewState] = useState<"grid" | "list">("grid");
  useEffect(() => {
    setViewState(readStoredView() ?? (isMobile ? "list" : "grid"));
  }, [isMobile]);
  function setView(next: "grid" | "list") {
    setViewState(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // localStorage non disponibile: la preferenza non persiste, non bloccante.
    }
  }

  const [treeOpen, setTreeOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // Filtro locale della vista "Tutti i clienti" (client-side, nessun round-trip
  // al router — a differenza della ricerca dell'albero laterale, che invece
  // aggiorna `?q=`).
  const [clientFilter, setClientFilter] = useState("");
  // Solo l'id + l'ancora, mai la nota intera: il contenuto mostrato va sempre
  // derivato da `notes` (v. `quickViewNote` sotto) così la quick-view non può
  // mai restare "congelata" su uno snapshot stale (rinomina/pin/colore) né
  // sopravvivere alla scomparsa della nota (cancellata altrove, spostata fuori
  // dalla vista corrente — v. effect qui sotto).
  const [quickView, setQuickView] = useState<{ noteId: string; anchorEl: HTMLElement } | null>(
    null,
  );
  const quickViewNote = quickView ? (notes.find((n) => n.id === quickView.noteId) ?? null) : null;
  useEffect(() => {
    if (quickView && !notes.some((n) => n.id === quickView.noteId)) setQuickView(null);
  }, [notes, quickView]);

  const [drag, setDrag] = useState<{ id: string; label: string } | null>(null);
  const dragPosRef = useRef({ x: 0, y: 0 });
  const ghostRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();

  // Manuale è significativo solo dentro una cartella con sort=manual e senza
  // un filtro di ricerca attivo: `reorderNotesInPlace` rinumera 0..n-1 solo il
  // sottoinsieme mostrato, e con `q` quel sottoinsieme non è l'intera cartella
  // (v. review: scramble di sortOrder). Stesso trattamento degli altri sort.
  const canReorderNotes = location.type === "folder" && sort === "manual" && !q;
  const canCreateHere = location.type !== "clients-index" && location.type !== "recent";

  function pushParams(mutate: (qs: URLSearchParams) => void) {
    const qs = new URLSearchParams(searchParams.toString());
    // Cambiare filtro/ordinamento riparte da pagina 1: la pagina 3 della
    // query precedente quasi mai esiste in quella nuova.
    qs.delete("page");
    mutate(qs);
    const query = qs.toString();
    router.push(`${basePath}${query ? `?${query}` : ""}`);
  }

  function setSort(next: NoteSort) {
    pushParams((qs) => {
      if (next === "updated") qs.delete("sort");
      else qs.set("sort", next);
    });
  }

  const { readOnly } = useReadOnly();
  const canEditNote = useCallback(
    (note: NoteData) => !readOnly && canEditNoteClient(note, actorId, isPrivileged),
    [actorId, isPrivileged, readOnly],
  );

  const moveGhostTo = useCallback((x: number, y: number) => {
    dragPosRef.current = { x, y };
    if (ghostRef.current) {
      ghostRef.current.style.left = `${x - 110}px`;
      ghostRef.current.style.top = `${y - 16}px`;
    }
  }, []);

  const reorderNotesInPlace = useCallback(
    (noteId: string, index: number) => {
      if (location.type !== "folder") return;
      const prev = notes;
      // Solo le note NON fissate partecipano al riordino manuale (le fissate
      // vivono nella loro sezione a parte, mai trascinabili — v. canDrag in
      // onCardPointerDown): l'indice di drop e l'elenco persistito devono
      // essere la STESSA collezione, altrimenti le fissate si spostano a ogni
      // riordino pur non essendo mai state toccate.
      const ids = notes.filter((n) => !n.pinned && n.id !== noteId).map((n) => n.id);
      const clamped = Math.max(0, Math.min(index, ids.length));
      ids.splice(clamped, 0, noteId);
      setNotes((ns) => {
        const byId = new Map(ns.map((n) => [n.id, n]));
        const reorderedOthers = ids.map((id, i) => ({ ...byId.get(id)!, sortOrder: i }));
        const pinnedNotes = ns.filter((n) => n.pinned);
        return [...pinnedNotes, ...reorderedOthers];
      });
      startTransition(async () => {
        const res = await reorderNotesAction(location.folderId, ids, kind);
        if (!res.ok) {
          setNotes(prev);
          toast.error(res.error);
        }
      });
    },
    [notes, location, kind],
  );

  const openCard = useCallback(
    (note: NoteData, anchorEl: HTMLElement) => {
      if (isMobile) router.push(`/dashboard/note/${note.id}`);
      else setQuickView({ noteId: note.id, anchorEl });
    },
    [isMobile, router],
  );

  const onCardPointerDown = useCallback(
    (e: React.PointerEvent, note: NoteData) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const cardEl = e.currentTarget as HTMLElement;
      const isTouch = e.pointerType !== "mouse";
      // Le fissate non entrano nel riordino manuale (v. reorderNotesInPlace):
      // restano sempre in cima, trascinarle non avrebbe alcun effetto visibile
      // ma sporcherebbe il sortOrder delle altre.
      const canDrag = canReorderNotes && !note.pinned;
      const startX = e.clientX;
      const startY = e.clientY;
      let pickedUp = false;
      let canceled = false;
      let timer: number | null = null;

      function pickUp() {
        pickedUp = true;
        if (isTouch && typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(10);
        }
        dragPosRef.current = { x: startX, y: startY };
        setDrag({ id: note.id, label: note.title ?? "Nota" });
      }

      if (canDrag && isTouch) {
        timer = window.setTimeout(() => {
          timer = null;
          if (!canceled) pickUp();
        }, LONG_PRESS_MS);
      }

      function handleMove(ev: PointerEvent) {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!pickedUp) {
          if (!canDrag) return;
          if (isTouch) {
            if (dist > TOUCH_SCROLL_CANCEL && timer) {
              canceled = true;
              clearTimeout(timer);
              timer = null;
            }
            return;
          }
          if (dist < MOUSE_DRAG_THRESHOLD) return;
          pickedUp = true;
          ev.preventDefault();
          dragPosRef.current = { x: ev.clientX, y: ev.clientY };
          setDrag({ id: note.id, label: note.title ?? "Nota" });
          return;
        }
        ev.preventDefault();
        moveGhostTo(ev.clientX, ev.clientY);
      }

      function handleUp(ev: PointerEvent) {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        if (timer) clearTimeout(timer);
        const wasDragging = pickedUp;
        setDrag(null);
        if (!wasDragging) {
          if (canceled) return;
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (dist > MOUSE_DRAG_THRESHOLD) return;
          // Sola lettura o meno, il tap/click apre sempre la quick-view (F):
          // solo le voci del kebab che modificano sono gate su canEdit.
          openCard(note, cardEl);
          return;
        }
        const insideArea = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest("[data-notes-area]");
        if (!insideArea) return;
        const index = dropIndexAt(ev.clientY, note.id);
        reorderNotesInPlace(note.id, index);
      }

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [canReorderNotes, moveGhostTo, reorderNotesInPlace, openCard],
  );

  // Vista "Tutti i clienti": con note per primi (per conteggio decrescente),
  // poi il resto in ordine alfabetico — così i clienti "attivi" emergono senza
  // nascondere gli altri.
  const sortedClientTiles = useMemo(() => {
    return [...clientTiles].sort((a, b) => {
      const countA = clientCounts[a.id] ?? 0;
      const countB = clientCounts[b.id] ?? 0;
      if (countA > 0 && countB === 0) return -1;
      if (countA === 0 && countB > 0) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [clientTiles, clientCounts]);
  const filteredClientTiles = useMemo(() => {
    const needle = clientFilter.trim().toLowerCase();
    if (!needle) return sortedClientTiles;
    return sortedClientTiles.filter((c) => c.name.toLowerCase().includes(needle));
  }, [sortedClientTiles, clientFilter]);

  const title = locationTitle(location, allFolders, labels);
  // "all"/"client" sono paginate: `notes.length` è solo la pagina corrente,
  // il subtitle deve riflettere il totale vero della query (`notesTotal`).
  // La cartella non pagina: il suo `notes.length` è già il totale.
  const displayCount =
    location.type === "folder" || notesTotal === undefined ? notes.length : notesTotal;
  const subtitle = locationSubtitle(location, displayCount, allFolders, labels);

  const defaultFolderId = location.type === "folder" ? location.folderId : undefined;
  const fixedClientId = location.type === "client" ? location.clientId : undefined;

  const pinned = notes.filter((n) => n.pinned);
  const others = notes.filter((n) => !n.pinned);
  const showSections = pinned.length > 0;

  const showNotesGrid =
    location.type === "folder" || location.type === "client" || location.type === "all";
  const showPagination =
    (location.type === "all" || location.type === "client") && notesTotal !== undefined;

  function renderNote(note: NoteData) {
    return (
      <NoteCard
        key={note.id}
        note={note}
        view={view}
        authorName={userNames[note.authorId]}
        clientName={note.clientId ? clientNameById[note.clientId] : undefined}
        canEdit={canEditNote(note)}
        isAuthor={note.authorId === actorId}
        users={users}
        folders={allFolders}
        dragging={drag?.id === note.id}
        onPointerDown={(e) => onCardPointerDown(e, note)}
      />
    );
  }

  let emptyMessage: { title: string; helper: string } | null = null;
  if (showNotesGrid && notes.length === 0) {
    if (q) {
      emptyMessage = {
        title: `Nessuna ${labels.itemOne} trovata per «${q}».`,
        helper: "Prova un altro termine di ricerca.",
      };
    } else if (location.type === "folder") {
      emptyMessage = {
        title: `Questa cartella non ha ancora ${labels.itemMany}.`,
        helper: `Crea la prima ${labels.itemOne} per iniziare.`,
      };
    } else {
      emptyMessage = {
        title: `Nessuna ${labels.itemOne} qui.`,
        helper: `Crea una nuova ${labels.itemOne} per iniziare.`,
      };
    }
  }

  const gridClass =
    view === "grid" ? "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" : "space-y-2";

  return (
    <PresenceProvider>
      <div className="flex min-h-0 flex-1 gap-0">
        <aside className="hidden w-64 shrink-0 border-r pr-4 md:block">
          <NoteTreePanel
            kind={kind}
            basePath={basePath}
            folders={allFolders}
            folderCounts={folderCounts}
            clients={allClients}
            clientCounts={clientCounts}
            totalNotes={totalNotes}
            trashCount={trashCount}
            activeLocation={location}
            q={q}
            isPrivileged={isPrivileged}
            actorId={actorId}
            users={users}
          />
        </aside>

        <div className="flex min-h-0 flex-1 flex-col gap-4 md:overflow-y-auto md:pl-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0 md:hidden"
                aria-label="Cartelle e clienti"
                onClick={() => setTreeOpen(true)}
              >
                <FolderTree className="size-4" />
              </Button>
              <div className="min-w-0 space-y-0.5">
                <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
                {subtitle ? (
                  <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="sm" className="gap-1.5">
                    <ArrowDownUp className="size-3.5" />
                    <span className="hidden sm:inline">
                      {SORT_OPTIONS.find((o) => o.value === sort)?.label ?? "Ordina"}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {SORT_OPTIONS.map((o) => (
                    <DropdownMenuItem key={o.value} onSelect={() => setSort(o.value)}>
                      {o.value === sort ? <Check className="size-3.5" /> : <span className="w-3.5" />}
                      {o.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              <div className="hidden items-center gap-0.5 rounded-md border p-0.5 sm:flex">
                <Button
                  type="button"
                  size="icon-sm"
                  variant={view === "grid" ? "secondary" : "ghost"}
                  aria-label="Vista a griglia"
                  onClick={() => setView("grid")}
                >
                  <LayoutGrid className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant={view === "list" ? "secondary" : "ghost"}
                  aria-label="Vista a elenco"
                  onClick={() => setView("list")}
                >
                  <List className="size-3.5" />
                </Button>
              </div>

              {/* Su mobile la creazione passa dal FAB: niente doppio bottone. */}
              {canCreateHere ? (
                <Button
                  type="button"
                  className="hidden md:inline-flex"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="size-4" />
                  {labels.create}
                </Button>
              ) : null}
            </div>
          </div>

          {location.type === "recent" ? <RecentNotes actorId={actorId} /> : null}

          {location.type === "clients-index" ? (
            <div className="space-y-3">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={clientFilter}
                  onChange={(e) => setClientFilter(e.target.value)}
                  placeholder="Filtra clienti…"
                  className="h-8 pl-8 text-sm"
                />
              </div>

              {clientTiles.length === 0 ? (
                <EmptyState
                  title="Nessun cliente"
                  hint="I clienti compariranno qui non appena ne aggiungi uno."
                  size="default"
                  className="flex-1"
                />
              ) : filteredClientTiles.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-1 py-16 text-center">
                  <p className="text-sm font-medium text-muted-foreground">
                    {`Nessun cliente trovato per «${clientFilter.trim()}».`}
                  </p>
                  <p className="text-xs text-muted-foreground/70">Prova un altro termine di ricerca.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredClientTiles.map((c) => {
                    const count = clientCounts[c.id] ?? 0;
                    return (
                      <Link
                        key={c.id}
                        href={`${basePath}?client=${c.id}`}
                        className="flex items-center gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-foreground/20"
                      >
                        <span
                          className={cn(
                            "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-medium text-white",
                            EVENT_SOLID_CLASS[eventTone(c.id)],
                          )}
                        >
                          {initials(c.name) || "?"}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{c.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {count === 0
                              ? `Nessuna ${labels.itemOne}`
                              : countLabel(count, labels)}
                          </p>
                        </div>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {showNotesGrid ? (
            emptyMessage ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-1 py-16 text-center">
                <p className="text-sm font-medium text-muted-foreground">{emptyMessage.title}</p>
                <p className="text-xs text-muted-foreground/70">{emptyMessage.helper}</p>
              </div>
            ) : showSections ? (
              <div className="space-y-4">
                <section className="space-y-2">
                  <h2 className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    <Pin className="size-3" />
                    Fissate
                  </h2>
                  <div data-notes-area className={gridClass}>
                    {pinned.map(renderNote)}
                  </div>
                </section>
                <section className="space-y-2">
                  <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Altre
                  </h2>
                  <div data-notes-area data-notes-reorder className={gridClass}>
                    {others.map(renderNote)}
                    {view === "grid" ? (
                      <button
                        type="button"
                        onClick={() => setCreateOpen(true)}
                        className="flex min-h-[104px] items-center justify-center gap-1.5 rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      >
                        <Plus className="size-4 shrink-0" />
                        {labels.create}
                      </button>
                    ) : null}
                  </div>
                </section>
              </div>
            ) : (
              <div data-notes-area data-notes-reorder className={gridClass}>
                {others.map(renderNote)}
                {view === "grid" ? (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="flex min-h-[104px] items-center justify-center gap-1.5 rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                  >
                    <Plus className="size-4 shrink-0" />
                    {labels.create}
                  </button>
                ) : null}
              </div>
            )
          ) : null}

          {showPagination ? (
            <PaginationNav
              page={notesPage}
              pageSize={notesPageSize}
              total={notesTotal!}
              itemsLabel={labels.itemMany}
              params={{
                sort: sort === "updated" ? undefined : sort,
                q: q || undefined,
                client: location.type === "client" ? location.clientId : undefined,
              }}
            />
          ) : null}
        </div>
      </div>

      {/* Drawer mobile dell'albero cartelle/clienti */}
      <Sheet open={treeOpen} onOpenChange={setTreeOpen}>
        <SheetContent
          side="left"
          className="w-[85vw] max-w-xs gap-0 p-4"
          // Niente autofocus sul campo di ricerca: su mobile aprirebbe la
          // tastiera coprendo metà albero.
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <SheetTitle className="pr-8 text-base font-semibold tracking-tight">
            {labels.treeTitle}
          </SheetTitle>
          <SheetDescription className="sr-only">
            Cerca e naviga tra cartelle, clienti e cestino.
          </SheetDescription>
          <div className="mt-3 min-h-0 flex-1">
            <NoteTreePanel
              kind={kind}
              basePath={basePath}
              folders={allFolders}
              folderCounts={folderCounts}
              clients={allClients}
              clientCounts={clientCounts}
              totalNotes={totalNotes}
              trashCount={trashCount}
              activeLocation={location}
              q={q}
              isPrivileged={isPrivileged}
              actorId={actorId}
              users={users}
              onNavigate={() => setTreeOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* FAB di creazione (mobile) */}
      {canCreateHere ? (
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          aria-label={labels.create}
          className="fixed right-4 bottom-5 z-10 flex size-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
        >
          <Plus className="size-6" />
        </button>
      ) : null}

      <NoteCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        kind={kind}
        folders={allFolders}
        clients={allClients}
        defaultFolderId={defaultFolderId}
        fixedClientId={fixedClientId}
        users={users}
      />

      <NoteQuickView
        note={quickViewNote}
        anchorEl={quickView?.anchorEl ?? null}
        open={quickView !== null}
        onOpenChange={(open) => {
          if (!open) setQuickView(null);
        }}
        clientName={
          quickViewNote?.clientId ? clientNameById[quickViewNote.clientId] : undefined
        }
        canEdit={quickViewNote ? canEditNote(quickViewNote) : false}
        isAuthor={quickViewNote?.authorId === actorId}
        users={users}
        folders={allFolders}
        // Chiude subito, senza aspettare il round-trip di router.refresh():
        // l'effect sopra resta la rete di sicurezza per la cancellazione
        // avviata altrove (es. kebab della card mentre la quick-view è aperta).
        onDeleted={() => setQuickView(null)}
      />

      {drag ? (
        <div
          ref={ghostRef}
          className="pointer-events-none fixed z-50 w-56 rounded-md border bg-background p-2.5 shadow-lg"
          style={{
            left: dragPosRef.current.x - 110,
            top: dragPosRef.current.y - 16,
            transform: "rotate(2deg)",
          }}
        >
          <span className="flex items-center gap-1.5 truncate text-sm leading-snug font-medium">
            {drag.label}
          </span>
        </div>
      ) : null}
    </PresenceProvider>
  );
}
