"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Lock,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteKind } from "@/modules/notes/note.types";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { createNoteFolderAction, type NoteFolderActionState } from "./folder-actions";
import { FolderActionsMenu } from "./folder-actions-menu";
import {
  ancestorIds,
  buildFolderTree,
  rollupFolderCounts,
  type FolderTreeNode,
} from "./note-folder-tree";
import type { BoardLocation } from "./note-location";

const EXPANDED_STORAGE_KEY = "note:tree:expanded";

/**
 * Il cestino è uno solo per le due sezioni (v. listDeletedNotesQuerySchema):
 * anche dall'albero KB si apre quello della board Note.
 */
const TRASH_HREF = "/dashboard/note?trash=1";

/** Lessico e voci dell'albero per sezione: stessa struttura, board diverse. */
const TREE_LABELS: Record<
  NoteKind,
  { all: string; searchPlaceholder: string; showRecent: boolean }
> = {
  NOTE: { all: "Tutte le note", searchPlaceholder: "Cerca nelle note…", showRecent: true },
  // "Aperte di recente" legge una cronologia locale che non distingue la
  // sezione (v. recent-notes.tsx): nella KB mostrerebbe anche note operative.
  KNOWLEDGE: {
    all: "Tutte le voci",
    searchPlaceholder: "Cerca nella knowledge base…",
    showRecent: false,
  },
};

function readExpanded(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function writeExpanded(ids: Set<string>): void {
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // localStorage non disponibile: l'espansione non persiste, non bloccante.
  }
}

/** Riga di navigazione dell'albero: icona, etichetta, contatore/lock a destra. */
function TreeRow({
  href,
  active,
  icon,
  label,
  count,
  indent = 0,
  onNavigate,
  trailing,
  className,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  label: React.ReactNode;
  count?: number;
  indent?: number;
  onNavigate?: () => void;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      style={indent ? { paddingLeft: `${indent}px` } : undefined}
      className={cn(
        "group/row flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted",
        active && "bg-accent font-medium text-accent-foreground",
        className,
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
      {typeof count === "number" ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
      ) : null}
    </Link>
  );
}

function FolderRow({
  node,
  basePath,
  rollup,
  expanded,
  onToggle,
  activeFolderId,
  users,
  isPrivileged,
  actorId,
  onNavigate,
}: {
  node: FolderTreeNode;
  basePath: string;
  rollup: Map<string, number>;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  activeFolderId: string | null;
  users: { id: string; name: string }[];
  isPrivileged: boolean;
  actorId: string;
  onNavigate?: () => void;
}) {
  const isOpen = expanded.has(node.id);
  const isActive = activeFolderId === node.id;
  const hasChildren = node.children.length > 0;
  const parentHref = node.parentId ? `${basePath}?folder=${node.parentId}` : basePath;

  return (
    <div>
      <div className="group/row relative flex items-center">
        {hasChildren ? (
          <button
            type="button"
            aria-label={isOpen ? "Comprimi" : "Espandi"}
            onClick={() => onToggle(node.id)}
            style={{ left: `${node.depth * 16}px` }}
            className="absolute z-10 flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
          </button>
        ) : null}
        <TreeRow
          href={`${basePath}?folder=${node.id}`}
          active={isActive}
          indent={node.depth * 16 + 20}
          onNavigate={onNavigate}
          className="flex-1 pr-1"
          icon={
            isOpen ? (
              <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <Folder className="size-4 shrink-0 text-muted-foreground" />
            )
          }
          label={node.name}
          count={rollup.get(node.id) ?? 0}
          trailing={
            !node.isPublic ? (
              <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Cartella privata" />
            ) : undefined
          }
        />
        <div
          className={cn(
            "shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 max-md:opacity-100",
            isActive && "opacity-100",
          )}
        >
          <FolderActionsMenu
            folder={node}
            users={users}
            canManageVisibility={node.createdById === actorId}
            canDelete={node.createdById === actorId || isPrivileged}
            parentHref={parentHref}
          />
        </div>
      </div>
      {hasChildren && isOpen
        ? node.children.map((child) => (
            <FolderRow
              key={child.id}
              node={child}
              basePath={basePath}
              rollup={rollup}
              expanded={expanded}
              onToggle={onToggle}
              activeFolderId={activeFolderId}
              users={users}
              isPrivileged={isPrivileged}
              actorId={actorId}
              onNavigate={onNavigate}
            />
          ))
        : null}
    </div>
  );
}

/**
 * Riga di creazione in fondo all'albero: crea SEMPRE una cartella radice
 * (`parentId` fisso a `null`) — prima creava dentro la cartella attiva
 * (`activeFolderId`), il che era invisibile/confuso perché non c'era alcun
 * indizio visivo di "dove" sarebbe finita la nuova cartella. Le sottocartelle
 * si creano dal kebab della cartella genitore ("Nuova sottocartella", v.
 * folder-actions-menu.tsx), dove il contesto è esplicito.
 */
function NewFolderRow({
  parentId,
  kind,
  indent = 20,
}: {
  parentId: string | null;
  kind: NoteKind;
  indent?: number;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, action, pending] = useFormAction(
    createNoteFolderAction,
    {} as NoteFolderActionState,
  );

  useActionSuccess(state, () => setShowCreate(false));
  useEffect(() => {
    if (showCreate) inputRef.current?.focus();
  }, [showCreate]);

  if (!showCreate) {
    return (
      <button
        type="button"
        style={{ paddingLeft: `${indent}px` }}
        className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => setShowCreate(true)}
      >
        <FolderPlus className="size-4 shrink-0" />
        Nuova cartella
      </button>
    );
  }

  return (
    <form
      action={action}
      style={{ paddingLeft: `${indent}px` }}
      className="flex items-center gap-1 py-0.5 pr-1"
    >
      <input type="hidden" name="parentId" value={parentId ?? ""} />
      <input type="hidden" name="kind" value={kind} />
      <Input
        ref={inputRef}
        name="name"
        placeholder="Nome…"
        className="h-7 text-sm"
        onKeyDown={(e) => {
          if (e.key === "Escape") setShowCreate(false);
        }}
      />
      <Button type="submit" size="icon-xs" variant="ghost" disabled={pending} aria-label="Crea cartella">
        <Check className="size-3.5" />
      </Button>
      <Button type="button" size="icon-xs" variant="ghost" onClick={() => setShowCreate(false)}>
        <X className="size-3.5" />
      </Button>
      {state.error ? <span className="text-xs text-destructive">{state.error}</span> : null}
    </form>
  );
}

export function NoteTreePanel({
  kind = "NOTE",
  basePath = "/dashboard/note",
  folders,
  folderCounts,
  clients,
  clientCounts,
  totalNotes,
  trashCount,
  activeLocation,
  q,
  isPrivileged,
  actorId,
  users,
  onNavigate,
}: {
  /** Sezione dell'albero: board Note (default) o Knowledge Base. */
  kind?: NoteKind;
  /** Rotta della board: destinazione di tutti i link dell'albero e della ricerca. */
  basePath?: string;
  /** Cartelle visibili della sezione `kind`. */
  folders: NoteFolderData[];
  folderCounts: Record<string, number>;
  clients: { id: string; name: string }[];
  clientCounts: Record<string, number>;
  totalNotes: number;
  trashCount: number;
  activeLocation: BoardLocation;
  q: string;
  isPrivileged: boolean;
  actorId: string;
  users: { id: string; name: string }[];
  /** Chiamata dopo ogni navigazione (chiude il drawer mobile). */
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const labels = TREE_LABELS[kind];
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const rollup = useMemo(() => rollupFolderCounts(tree, folderCounts), [tree, folderCounts]);

  const activeFolderId = activeLocation.type === "folder" ? activeLocation.folderId : null;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const stored = readExpanded();
    if (activeFolderId) {
      for (const id of ancestorIds(folders, activeFolderId)) stored.add(id);
    }
    setExpanded(stored);
    // Solo al mount (e quando cambia la cartella attiva): non vogliamo
    // richiudere le cartelle che l'utente ha aperto a mano.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFolderId]);

  function toggleExpanded(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeExpanded(next);
      return next;
    });
  }

  // Debounce della ricerca: aggiorna `?q=` preservando folder/client/view.
  // Eccezione: "Aperte di recente" e "Tutti i clienti" (view=recent/clients)
  // non interrogano affatto le note (v. page.tsx), quindi digitare lì non
  // farebbe nulla di visibile — si droppano `view`/`client` così la ricerca
  // atterra sui risultati di "Tutte le note".
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === (q ?? "")) return;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams(searchParams.toString());
      if (activeLocation.type === "recent" || activeLocation.type === "clients-index") {
        qs.delete("view");
        qs.delete("client");
      }
      if (trimmed) qs.set("q", trimmed);
      else qs.delete("q");
      router.push(`${basePath}?${qs.toString()}`);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const clientRows = clients
    .filter((c) => (clientCounts[c.id] ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={labels.searchPlaceholder}
          className="h-8 pl-8 text-sm"
        />
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain">
        <div className="space-y-0.5">
          <TreeRow
            href={basePath}
            active={activeLocation.type === "all"}
            icon={<FileText className="size-4 shrink-0 text-muted-foreground" />}
            label={labels.all}
            count={totalNotes}
            onNavigate={onNavigate}
          />
          {labels.showRecent ? (
            <TreeRow
              href={`${basePath}?view=recent`}
              active={activeLocation.type === "recent"}
              icon={<Clock className="size-4 shrink-0 text-muted-foreground" />}
              label="Aperte di recente"
              onNavigate={onNavigate}
            />
          ) : null}
        </div>

        <div className="space-y-0.5">
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Cartelle
          </p>
          {tree.map((node) => (
            <FolderRow
              key={node.id}
              node={node}
              basePath={basePath}
              rollup={rollup}
              expanded={expanded}
              onToggle={toggleExpanded}
              activeFolderId={activeFolderId}
              users={users}
              isPrivileged={isPrivileged}
              actorId={actorId}
              onNavigate={onNavigate}
            />
          ))}
          <NewFolderRow parentId={null} kind={kind} />
        </div>

        <div className="space-y-0.5">
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Clienti
          </p>
          {clientRows.map((c) => (
            <TreeRow
              key={c.id}
              href={`${basePath}?client=${c.id}`}
              active={activeLocation.type === "client" && activeLocation.clientId === c.id}
              icon={
                <span
                  className={cn("size-2 shrink-0 rounded-full", EVENT_SOLID_CLASS[eventTone(c.id)])}
                />
              }
              label={c.name}
              count={clientCounts[c.id] ?? 0}
              onNavigate={onNavigate}
            />
          ))}
          <TreeRow
            href={`${basePath}?view=clients`}
            active={activeLocation.type === "clients-index"}
            icon={<Users className="size-4 shrink-0 text-muted-foreground" />}
            label="Tutti i clienti"
            onNavigate={onNavigate}
          />
        </div>
      </div>

      <div className="shrink-0 border-t pt-2">
        <TreeRow
          href={TRASH_HREF}
          active={false}
          icon={<Trash2 className="size-4 shrink-0 text-muted-foreground" />}
          label="Cestino"
          count={trashCount}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}
