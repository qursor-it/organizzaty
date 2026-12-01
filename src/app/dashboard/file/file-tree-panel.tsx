"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronRight,
  Files,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Lock,
  Search,
  Users,
  X,
} from "lucide-react";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ancestorIds,
  buildFolderTree,
  rollupFolderCounts,
} from "@/lib/folder-tree";
import { cn } from "@/lib/utils";
import {
  DIRECT_FILE_FILTER,
  ROOT_FOLDER_FILTER,
} from "@/modules/attachments/attachment.schema";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { FILE_CATEGORIES } from "./file-categories";
import {
  readExpandedFolderIds,
  writeExpandedFolderIds,
  type FileFolderTreeNode,
} from "./file-folder-tree";
import type { FileLocation } from "./file-location";
import { createFileFolderAction, type FileFolderActionState } from "./folder-actions";
import { FolderActionsMenu } from "./folder-actions-menu";

const BASE_PATH = "/dashboard/file";

/** Categorie mostrate nella sezione "Per tipo" (i clienti hanno la loro sezione). */
const CATEGORY_ROWS = ["task", "project", "lead", "note"] as const;
/** Categorie economiche: visibili solo con `attachments:manage`. */
const ECONOMIC_CATEGORY_ROWS = ["quote", "invoice"] as const;

/** Riga di navigazione dell'albero: icona, etichetta, contatore/lucchetto a destra. */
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
  rollup,
  expanded,
  onToggle,
  activeFolderId,
  users,
  canWriteFolders,
  canDeleteAnyFolder,
  actorId,
  onNavigate,
}: {
  node: FileFolderTreeNode;
  rollup: Map<string, number>;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  activeFolderId: string | null;
  users: { id: string; name: string }[];
  canWriteFolders: boolean;
  canDeleteAnyFolder: boolean;
  actorId: string;
  onNavigate?: () => void;
}) {
  const isOpen = expanded.has(node.id);
  const isActive = activeFolderId === node.id;
  const hasChildren = node.children.length > 0;
  const parentHref = node.parentId
    ? `${BASE_PATH}?folder=${node.parentId}`
    : `${BASE_PATH}?folder=${ROOT_FOLDER_FILTER}`;

  return (
    <div>
      <div className="group/row relative flex items-center">
        {hasChildren ? (
          <button
            type="button"
            aria-label={isOpen ? "Comprimi" : "Espandi"}
            onClick={() => onToggle(node.id)}
            style={{ left: `${node.depth * 16 + 8}px` }}
            className="absolute z-10 flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
          </button>
        ) : null}
        <TreeRow
          href={`${BASE_PATH}?folder=${node.id}`}
          active={isActive}
          indent={node.depth * 16 + 28}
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
        {canWriteFolders ? (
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
              canDelete={node.createdById === actorId || canDeleteAnyFolder}
              parentHref={parentHref}
            />
          </div>
        ) : null}
      </div>
      {hasChildren && isOpen
        ? node.children.map((child) => (
            <FolderRow
              key={child.id}
              node={child}
              rollup={rollup}
              expanded={expanded}
              onToggle={onToggle}
              activeFolderId={activeFolderId}
              users={users}
              canWriteFolders={canWriteFolders}
              canDeleteAnyFolder={canDeleteAnyFolder}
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
 * (`parentId` fisso a `null`), come nelle note — creare dentro la cartella
 * attiva sarebbe invisibile, senza alcun indizio di dove finisca la cartella
 * nuova. Le sottocartelle si creano dal kebab del genitore, dove il contesto è
 * esplicito.
 */
function NewFolderRow({ indent = 28 }: { indent?: number }) {
  const [showCreate, setShowCreate] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, action, pending] = useFormAction(
    createFileFolderAction,
    {} as FileFolderActionState,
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
      <input type="hidden" name="parentId" value="" />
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

export function FileTreePanel({
  folders,
  folderCounts,
  clients,
  clientCounts,
  totalFiles,
  activeLocation,
  q,
  actorId,
  users,
  canWriteFolders,
  canDeleteAnyFolder,
  canManage,
  onNavigate,
}: {
  folders: FileFolderData[];
  /** Conteggio dei caricamenti diretti per cartella; chiave "" = radice. */
  folderCounts: Record<string, number>;
  clients: { id: string; name: string }[];
  clientCounts: Record<string, number>;
  totalFiles: number;
  activeLocation: FileLocation;
  q: string;
  actorId: string;
  users: { id: string; name: string }[];
  canWriteFolders: boolean;
  canDeleteAnyFolder: boolean;
  /** `attachments:manage`: sblocca le categorie economiche (preventivi/fatture). */
  canManage: boolean;
  /** Chiamata dopo ogni navigazione (chiude il drawer mobile). */
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const rollup = useMemo(() => rollupFolderCounts(tree, folderCounts), [tree, folderCounts]);

  const activeFolderId =
    activeLocation.type === "folder" ? activeLocation.folderId : null;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const stored = readExpandedFolderIds();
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
      writeExpandedFolderIds(next);
      return next;
    });
  }

  // Debounce della ricerca: aggiorna `?q=` preservando folder/client/type/view.
  // Eccezione: l'indice clienti non interroga i file (v. page.tsx), quindi
  // digitare lì non mostrerebbe nulla — si droppa `view` così la ricerca
  // atterra sui risultati di "Tutti i file".
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === (q ?? "")) return;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams(searchParams.toString());
      if (activeLocation.type === "clients-index") qs.delete("view");
      qs.delete("page");
      if (trimmed) qs.set("q", trimmed);
      else qs.delete("q");
      const query = qs.toString();
      router.push(`${BASE_PATH}${query ? `?${query}` : ""}`);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const clientRows = clients
    .filter((c) => (clientCounts[c.id] ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  const directTotal = Object.values(folderCounts).reduce((a, b) => a + b, 0);
  const categoryRows = canManage
    ? [...CATEGORY_ROWS, ...ECONOMIC_CATEGORY_ROWS]
    : [...CATEGORY_ROWS];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cerca nei file…"
          className="h-8 pl-8 text-sm"
        />
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain">
        <div className="space-y-0.5">
          <TreeRow
            href={BASE_PATH}
            active={activeLocation.type === "all"}
            icon={<Files className="size-4 shrink-0 text-muted-foreground" />}
            label="Tutti i file"
            count={totalFiles}
            onNavigate={onNavigate}
          />
        </div>

        <div className="space-y-0.5">
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Caricamenti diretti
          </p>
          <TreeRow
            href={`${BASE_PATH}?folder=${ROOT_FOLDER_FILTER}`}
            active={activeLocation.type === "folder" && activeLocation.folderId === null}
            icon={<FolderUp className="size-4 shrink-0 text-muted-foreground" />}
            label="Radice"
            count={folderCounts[""] ?? 0}
            onNavigate={onNavigate}
          />
          {tree.map((node) => (
            <FolderRow
              key={node.id}
              node={node}
              rollup={rollup}
              expanded={expanded}
              onToggle={toggleExpanded}
              activeFolderId={activeFolderId}
              users={users}
              canWriteFolders={canWriteFolders}
              canDeleteAnyFolder={canDeleteAnyFolder}
              actorId={actorId}
              onNavigate={onNavigate}
            />
          ))}
          {canWriteFolders ? <NewFolderRow /> : null}
          <TreeRow
            href={`${BASE_PATH}?type=${DIRECT_FILE_FILTER}`}
            active={
              activeLocation.type === "category" &&
              activeLocation.entityType === DIRECT_FILE_FILTER
            }
            icon={<Files className="size-4 shrink-0 text-muted-foreground" />}
            label="Tutti i diretti"
            count={directTotal}
            onNavigate={onNavigate}
          />
        </div>

        <div className="space-y-0.5">
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Clienti
          </p>
          {clientRows.map((c) => (
            <TreeRow
              key={c.id}
              href={`${BASE_PATH}?client=${c.id}`}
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
            href={`${BASE_PATH}?view=clients`}
            active={activeLocation.type === "clients-index"}
            icon={<Users className="size-4 shrink-0 text-muted-foreground" />}
            label="Tutti i clienti"
            onNavigate={onNavigate}
          />
        </div>

        <div className="space-y-0.5">
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Per tipo
          </p>
          {categoryRows.map((type) => (
            <TreeRow
              key={type}
              href={`${BASE_PATH}?type=${type}`}
              active={
                activeLocation.type === "category" && activeLocation.entityType === type
              }
              icon={<Files className="size-4 shrink-0 text-muted-foreground" />}
              label={FILE_CATEGORIES[type].plural}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
