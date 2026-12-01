"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useLongTask } from "@/hooks/use-long-task";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, FolderTree, Loader2, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { folderPathLabel } from "@/lib/folder-tree";
import { initials } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import { DIRECT_FILE_FILTER } from "@/modules/attachments/attachment.schema";
import type { StorageUsage } from "@/modules/attachments/attachment.types";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";
import { uploadAttachmentAction } from "../_components/attachment-actions";
import { FileDropZone } from "../_components/file-drop-zone";
import { PageHeader } from "../_components/page-header";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { uploadDirectFileAction } from "./file-actions";
import { fileCategory } from "./file-categories";
import { FileDataTable, type FileRowData } from "./file-data-table";
import type { FileLocation } from "./file-location";
import { FileTreePanel } from "./file-tree-panel";
import { StorageUsageSection } from "./storage-usage";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

const BASE_PATH = "/dashboard/file";

function locationTitle(location: FileLocation, folders: FileFolderData[]): string {
  switch (location.type) {
    case "all":
      return "Gestione File";
    case "folder":
      return location.folderId
        ? (folders.find((f) => f.id === location.folderId)?.name ?? "Cartella")
        : "Caricamenti diretti";
    case "clients-index":
      return "Tutti i clienti";
    case "client":
      return location.clientName;
    case "category":
      return fileCategory(location.entityType).plural;
  }
}

function locationSubtitle(
  location: FileLocation,
  folders: FileFolderData[],
  total: number,
): string {
  const countLabel = `${total} file`;
  switch (location.type) {
    case "folder": {
      if (!location.folderId) return `${countLabel} · radice dei caricamenti diretti`;
      const path = folderPathLabel(folders, location.folderId);
      return path ? `${countLabel} · ${path}` : countLabel;
    }
    case "clients-index":
      return "Scegli un cliente per vederne i file.";
    case "client":
      return `${countLabel} collegati a questo cliente`;
    case "category":
      return `${countLabel} di questo tipo`;
    default:
      return `${countLabel} visibili`;
  }
}

/**
 * Guscio della pagina Gestione File: albero a sinistra (drawer su mobile),
 * contesto + azioni in alto, contenuto della location sotto. I permessi
 * arrivano già risolti dal server come flag: qui non si decide nulla.
 */
export function FileBoard({
  location,
  allFolders,
  clients,
  folderCounts,
  clientCounts,
  totalFiles,
  users,
  actorId,
  canUpload,
  canUploadClientFiles,
  canManage,
  canShare,
  canWriteFolders,
  canDeleteAnyFolder,
  usage,
  files,
  q,
  mimeGroup,
  entityTypeFilter,
  sort,
  dir,
  page,
  pageSize,
  total,
  tableSearchParams,
}: {
  location: FileLocation;
  allFolders: FileFolderData[];
  clients: { id: string; name: string }[];
  folderCounts: Record<string, number>;
  clientCounts: Record<string, number>;
  totalFiles: number;
  users: { id: string; name: string }[];
  actorId: string;
  canUpload: boolean;
  /** Upload nella cartella virtuale di un cliente: allegati dell'entità. */
  canUploadClientFiles: boolean;
  canManage: boolean;
  canShare: boolean;
  canWriteFolders: boolean;
  canDeleteAnyFolder: boolean;
  /** Presente solo nella Panoramica (l'unica vista che mostra lo spazio). */
  usage?: StorageUsage;
  files: FileRowData[];
  q: string;
  mimeGroup: string;
  entityTypeFilter: string;
  sort?: string;
  dir?: "asc" | "desc";
  page: number;
  pageSize: number;
  total: number;
  tableSearchParams: Record<string, string | undefined>;
}) {
  const router = useRouter();
  const [treeOpen, setTreeOpen] = useState(false);
  const [uploading, startUpload] = useLongTask();
  const [pendingFiles, setPendingFiles] = useState<string[]>([]);
  const [clientFilter, setClientFilter] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [pageDragging, setPageDragging] = useState(false);
  const dragCounterRef = useRef(0);

  // Cartella di destinazione dell'upload: quella aperta, altrimenti la radice.
  const uploadFolderId = location.type === "folder" ? location.folderId : null;

  const handleFiles = useCallback(
    (selected: File[]) => {
      for (const file of selected) {
        const fd = new FormData();
        fd.set("file", file);
        if (location.type === "client") {
          // Nella cartella virtuale di un cliente il file non ha una cartella
          // fisica: diventa un allegato dell'entità cliente.
          fd.set("entityType", "client");
          fd.set("entityId", location.clientId);
          fd.set("clientId", location.clientId);
        } else {
          fd.set("folderId", uploadFolderId ?? "");
        }
        const name = file.name;
        setPendingFiles((prev) => [...prev, name]);
        startUpload(async () => {
          try {
            const result =
              location.type === "client"
                ? await uploadAttachmentAction(fd)
                : await uploadDirectFileAction(fd);
            if (!result.ok) {
              toast.error(result.error);
              return;
            }
            toast.success(`"${name}" caricato`);
            router.refresh();
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : "Caricamento non riuscito",
            );
          } finally {
            setPendingFiles((prev) => prev.filter((n) => n !== name));
          }
        });
      }
    },
    [location, uploadFolderId, router, startUpload],
  );

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    // Materializza la selezione PRIMA di azzerare l'input: su Chromium
    // `value = ""` svuota la FileList e la selezione andrebbe persa.
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (selected.length === 0) return;
    handleFiles(selected);
  }

  const isDirectArea =
    location.type === "folder" ||
    (location.type === "category" && location.entityType === DIRECT_FILE_FILTER);
  const showUpload =
    (canUpload && (location.type === "all" || isDirectArea)) ||
    (location.type === "client" && canUploadClientFiles);

  const handlePageDragEnter = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (!showUpload) return;
      dragCounterRef.current++;
      if (dragCounterRef.current === 1) setPageDragging(true);
    },
    [showUpload],
  );

  const handlePageDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setPageDragging(false);
    }
  }, []);

  const handlePageDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (showUpload) e.dataTransfer.dropEffect = "copy";
    },
    [showUpload],
  );

  const handlePageDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = 0;
      setPageDragging(false);
      if (!showUpload) return;
      const dropped = Array.from(e.dataTransfer.files);
      if (dropped.length > 0) handleFiles(dropped);
    },
    [showUpload, handleFiles],
  );

  const tree = (
    <FileTreePanel
      folders={allFolders}
      folderCounts={folderCounts}
      clients={clients}
      clientCounts={clientCounts}
      totalFiles={totalFiles}
      activeLocation={location}
      q={q}
      actorId={actorId}
      users={users}
      canWriteFolders={canWriteFolders}
      canDeleteAnyFolder={canDeleteAnyFolder}
      canManage={canManage}
      onNavigate={() => setTreeOpen(false)}
    />
  );

  const table = (
    <FileDataTable
      files={files}
      folders={allFolders}
      basePath={BASE_PATH}
      searchParams={tableSearchParams}
      sort={sort}
      dir={dir}
      page={page}
      pageSize={pageSize}
      total={total}
      q={q}
      mimeGroup={mimeGroup}
      entityType={entityTypeFilter}
      showTypeFilter={location.type !== "folder"}
      canManage={canManage}
      canShare={canShare}
    />
  );

  const pendingList =
    pendingFiles.length > 0 ? (
      <div className="space-y-1">
        {pendingFiles.map((name) => (
          <div
            key={`pending-${name}`}
            className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3"
          >
            <span className="min-w-0 break-all text-sm text-muted-foreground">{name}</span>
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
          </div>
        ))}
      </div>
    ) : null;

  // Vista "Tutti i clienti": con file per primi (per conteggio decrescente),
  // poi il resto in ordine alfabetico. Il filtro è locale: nessun round-trip.
  const sortedClientTiles = useMemo(() => {
    return [...clients].sort((a, b) => {
      const countA = clientCounts[a.id] ?? 0;
      const countB = clientCounts[b.id] ?? 0;
      if (countA > 0 && countB === 0) return -1;
      if (countA === 0 && countB > 0) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [clients, clientCounts]);
  const filteredClientTiles = useMemo(() => {
    const needle = clientFilter.trim().toLowerCase();
    if (!needle) return sortedClientTiles;
    return sortedClientTiles.filter((c) => c.name.toLowerCase().includes(needle));
  }, [sortedClientTiles, clientFilter]);

  let content: React.ReactNode;
  if (location.type === "clients-index") {
    content = (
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

        {clients.length === 0 ? (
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
                  href={`${BASE_PATH}?client=${c.id}`}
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
                      {count === 0 ? "Nessun file" : `${count} file`}
                    </p>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  } else {
    content = (
      <>
        {location.type === "all" && usage ? <StorageUsageSection usage={usage} /> : null}
        {pendingList}
        {table}
      </>
    );
  }

  const dropFolderLabel =
    uploadFolderId
      ? (allFolders.find((f) => f.id === uploadFolderId)?.name ?? "cartella")
      : "radice";

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={handlePageDragEnter}
      onDragLeave={handlePageDragLeave}
      onDragOver={handlePageDragOver}
      onDrop={handlePageDrop}
    >
      <div className="flex min-h-0 flex-1 gap-0">
        <aside className="hidden w-64 shrink-0 border-r pr-4 md:block">{tree}</aside>

        <div className="flex min-h-0 flex-1 flex-col gap-4 md:overflow-y-auto md:pl-4">
          <PageHeader
            title={locationTitle(location, allFolders)}
            description={locationSubtitle(location, allFolders, total)}
            actions={
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0 md:hidden"
                  aria-label="Cartelle e categorie"
                  onClick={() => setTreeOpen(true)}
                >
                  <FolderTree className="size-4" />
                </Button>
                {showUpload ? (
                  <Button
                    type="button"
                    disabled={uploading}
                    onClick={() => inputRef.current?.click()}
                  >
                    {pendingFiles.length > 0 ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Upload className="size-4" />
                    )}
                    Carica file
                  </Button>
                ) : null}
              </>
            }
          />

          {/* Il drop sull'area contenuto vale solo dove il file finirebbe in un
              posto preciso: dentro una cartella (o nella radice). Altrove non
              c'è una destinazione ovvia e la zona resta inerte. */}
          {location.type === "folder" && canUpload ? (
            <FileDropZone onDrop={handleFiles} disabled={uploading}>
              <div className="space-y-4">{content}</div>
            </FileDropZone>
          ) : (
            <div className="space-y-4">{content}</div>
          )}
        </div>
      </div>

      <input ref={inputRef} type="file" multiple className="hidden" onChange={handleFileInput} />

      {/* Drawer mobile dell'albero cartelle/clienti/categorie */}
      <Sheet open={treeOpen} onOpenChange={setTreeOpen}>
        <SheetContent
          side="left"
          className="w-[85vw] max-w-xs gap-0 p-4"
          // Niente autofocus sul campo di ricerca: su mobile aprirebbe la
          // tastiera coprendo metà albero.
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <SheetTitle className="pr-8 text-base font-semibold tracking-tight">File</SheetTitle>
          <SheetDescription className="sr-only">
            Cerca e naviga tra cartelle, clienti e categorie.
          </SheetDescription>
          <div className="mt-3 min-h-0 flex-1">{tree}</div>
        </SheetContent>
      </Sheet>

      {pageDragging && showUpload ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-background px-12 py-10 shadow-lg">
            <Upload className="h-10 w-10 text-primary" />
            <p className="text-lg font-semibold text-foreground">
              Rilascia per caricare
            </p>
            <p className="text-sm text-muted-foreground">
              {location.type === "client"
                ? `I file verranno aggiunti agli allegati di «${location.clientName}»`
                : `I file verranno caricati in «${dropFolderLabel}»`}
            </p>
          </div>
        </div>
      ) : null}

      {uploading ? (
        <div className="pointer-events-none fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg border bg-background px-4 py-2.5 shadow-md">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span className="text-sm font-medium">Caricamento in corso…</span>
        </div>
      ) : null}
    </div>
  );
}
