"use client";

import { isRowOpenClick } from "../_components/link-table-row";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowUpRight,
  Download,
  Eye,
  FolderInput,
  Link2,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes } from "@/lib/format-size";
import { isPreviewableImage } from "@/lib/mime-utils";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { DIRECT_FILE_FILTER } from "@/modules/attachments/attachment.schema";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { FilePreviewDialog, type PreviewFile } from "../_components/file-preview-dialog";
import { SortableTableHead } from "../_components/sortable-table-head";
import { deleteFileAction, renameFileAction } from "./file-actions";
import { entityHref, fileCategory } from "./file-categories";
import { MoveFileDialog } from "./move-file-dialog";
import { ShareDialog } from "@/app/dashboard/condivisioni/share-dialog";
import { FileTypeIcon } from "@/components/file-type-icon";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";

/** Riga della tabella: già risolta lato server (nomi, percorsi, permessi). */
export interface FileRowData {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  /** null = caricamento diretto. */
  entityType: string | null;
  entityId: string | null;
  folderId: string | null;
  /** Percorso della cartella per i diretti ("Genitore / Cartella"), null = radice. */
  folderPath: string | null;
  uploadedByName: string;
  createdAtLabel: string;
  canMove: boolean;
  canRename: boolean;
  canDelete: boolean;
}

const MIME_GROUP_OPTIONS = [
  { value: "images", label: "Immagini" },
  { value: "documents", label: "Documenti" },
  { value: "archives", label: "Archivi" },
];

const TYPE_OPTIONS = [
  { value: DIRECT_FILE_FILTER, label: "Diretti" },
  { value: "client", label: "Clienti" },
  { value: "project", label: "Progetti" },
  { value: "task", label: "Task" },
  { value: "lead", label: "Lead" },
  { value: "candidate", label: "Colloqui" },
  { value: "note", label: "Note" },
  // File di una condivisione esterna. L'opzione è visibile a tutti: chi non ha
  // il modulo file_shares non vede comunque quelle righe (la clausola di
  // visibilità del service le esclude), il filtro gli resta solo vuoto.
  { value: "file_share", label: "Condivisioni" },
];

const ECONOMIC_TYPE_OPTIONS = [
  { value: "quote", label: "Preventivi" },
  { value: "invoice", label: "Fatture" },
];

/** Miniatura: anteprima reale per le immagini, icona di famiglia per il resto. */
function FileThumb({ file }: { file: FileRowData }) {
  if (isPreviewableImage(file.mimeType)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/api/v1/attachments/${file.id}/preview`}
        alt=""
        loading="lazy"
        className="size-9 rounded-md border object-cover"
      />
    );
  }
  return (
    <span className="flex size-9 items-center justify-center rounded-md border bg-muted/40">
      <FileTypeIcon mime={file.mimeType} className="size-4 text-muted-foreground" />
    </span>
  );
}

/**
 * Tabella della vista documentale globale, nel guscio standard delle pagine
 * elenco (filtri in testa, intestazioni ordinabili, paginazione in coda). Le
 * righe arrivano già risolte da page.tsx: qui non si decide nessun permesso,
 * si mostrano solo le voci che il server ha abilitato.
 */
export function FileDataTable({
  files,
  folders,
  basePath,
  searchParams,
  sort,
  dir,
  page,
  pageSize,
  total,
  q,
  mimeGroup,
  entityType,
  showTypeFilter,
  canManage,
  canShare,
}: {
  files: FileRowData[];
  folders: FileFolderData[];
  basePath: string;
  searchParams: Record<string, string | undefined>;
  sort?: string;
  dir?: "asc" | "desc";
  page: number;
  pageSize: number;
  total: number;
  q: string;
  mimeGroup: string;
  entityType: string;
  /** Il filtro per tipo non ha senso dentro una cartella (tutto è diretto). */
  showTypeFilter: boolean;
  canManage: boolean;
  /** Modulo condivisioni in gestione: abilita «Condividi tramite link». */
  canShare: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [previewFile, setPreviewFile] = useState<PreviewFile | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<FileRowData | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileRowData | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FileRowData | null>(null);
  const [shareTarget, setShareTarget] = useState<FileRowData | null>(null);

  function openPreview(file: FileRowData) {
    setPreviewFile(file);
    setPreviewOpen(true);
  }

  function openRename(file: FileRowData) {
    setRenameTarget(file);
    setRenameValue(file.fileName);
  }

  function submitRename() {
    const target = renameTarget;
    const trimmed = renameValue.trim();
    if (!target || !trimmed) return;
    startTransition(async () => {
      const res = await renameFileAction(target.id, trimmed);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("File rinominato");
      setRenameTarget(null);
      router.refresh();
    });
  }

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("id", target.id);
        await deleteFileAction(fd);
        toast.success("File eliminato");
        setDeleteTarget(null);
        router.refresh();
      } catch {
        toast.error("Eliminazione non riuscita");
      }
    });
  }

  const typeOptions = canManage ? [...TYPE_OPTIONS, ...ECONOMIC_TYPE_OPTIONS] : TYPE_OPTIONS;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="q"
            value={q}
            placeholder="Cerca per nome file…"
            aria-label="Cerca file"
            className="h-9 w-full sm:w-64"
          />
          <FilterSelect
            paramKey="mime"
            value={mimeGroup}
            placeholder="Tutti i formati"
            options={MIME_GROUP_OPTIONS}
            className="h-9 w-full sm:w-40"
            ariaLabel="Filtra per formato"
          />
          {showTypeFilter ? (
            <FilterSelect
              paramKey="type"
              value={entityType}
              placeholder="Tutti i tipi"
              options={typeOptions}
              className="h-9 w-full sm:w-40"
              ariaLabel="Filtra per tipo"
            />
          ) : null}
        </FilterBar>
      </div>

      {files.length === 0 ? (
        <EmptyState title="Nessun file" />
      ) : (
        <div className="overflow-x-auto">
          <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-11 w-14" />
                <SortableTableHead
                  label="Nome"
                  sortKey="fileName"
                  currentSort={sort}
                  currentDir={dir}
                  basePath={basePath}
                  searchParams={searchParams}
                  className="h-11 w-full font-medium text-muted-foreground"
                />
                <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                  Posizione
                </TableHead>
                <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                  Tipo
                </TableHead>
                <SortableTableHead
                  label="Dimensione"
                  sortKey="fileSize"
                  currentSort={sort}
                  currentDir={dir}
                  basePath={basePath}
                  searchParams={searchParams}
                  className="h-11 w-28 font-medium text-muted-foreground"
                />
                <TableHead className="h-11 w-40 font-medium text-muted-foreground">
                  Caricato da
                </TableHead>
                <SortableTableHead
                  label="Data"
                  sortKey="createdAt"
                  currentSort={sort}
                  currentDir={dir}
                  basePath={basePath}
                  searchParams={searchParams}
                  className="h-11 w-32 font-medium text-muted-foreground"
                />
                <TableHead className="h-11 w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.map((f) => {
                const category = fileCategory(f.entityType);
                const href = entityHref(f.entityType, f.entityId);
                const position = f.entityType
                  ? category.label
                  : (f.folderPath ?? "Caricamenti diretti");
                return (
                  <TableRow
                    key={f.id}
                    className="cursor-pointer border-border/60 hover:bg-muted/40"
                    onClick={(e) => {
                      if (isRowOpenClick(e)) openPreview(f);
                    }}
                  >
                    <TableCell className="py-3 align-middle">
                      <FileThumb file={f} />
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <button
                        type="button"
                        onClick={() => openPreview(f)}
                        title={f.fileName}
                        className="flex min-w-0 max-w-lg items-center gap-2 truncate text-left text-sm font-medium underline-offset-2 hover:underline"
                      >
                        <span className="min-w-0 truncate">{f.fileName}</span>
                      </button>
                    </TableCell>
                    <TableCell className="py-3 align-middle text-muted-foreground">
                      {href ? (
                        <Link
                          href={href}
                          className="inline-flex max-w-full items-center gap-1 truncate hover:text-foreground"
                        >
                          <span className="truncate">{position}</span>
                          <ArrowUpRight className="size-3.5 shrink-0" />
                        </Link>
                      ) : (
                        <span className="block truncate" title={position}>
                          {position}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center rounded-sm border px-2 py-1 text-xs font-medium",
                          SOFT_TONE_CLASS[category.tone],
                        )}
                      >
                        {category.label}
                      </span>
                    </TableCell>
                    <TableCell className="py-3 align-middle tabular-nums text-muted-foreground">
                      {formatBytes(f.fileSize)}
                    </TableCell>
                    <TableCell className="py-3 align-middle text-muted-foreground">
                      <span className="block truncate">{f.uploadedByName}</span>
                    </TableCell>
                    <TableCell className="py-3 align-middle tabular-nums text-muted-foreground">
                      {f.createdAtLabel}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Azioni: ${f.fileName}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onSelect={() => openPreview(f)}>
                            <Eye className="size-3.5" />
                            Anteprima
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <a href={`/api/v1/attachments/${f.id}/download`}>
                              <Download className="size-3.5" />
                              Scarica
                            </a>
                          </DropdownMenuItem>
                          {canShare ? (
                            <DropdownMenuItem onSelect={() => setShareTarget(f)}>
                              <Link2 className="size-3.5" />
                              Condividi tramite link
                            </DropdownMenuItem>
                          ) : null}
                          {f.canMove ? (
                            <DropdownMenuItem onSelect={() => setMoveTarget(f)}>
                              <FolderInput className="size-3.5" />
                              Sposta in cartella
                            </DropdownMenuItem>
                          ) : null}
                          {f.canRename ? (
                            <DropdownMenuItem onSelect={() => openRename(f)}>
                              <Pencil className="size-3.5" />
                              Rinomina
                            </DropdownMenuItem>
                          ) : null}
                          {href ? (
                            <DropdownMenuItem asChild>
                              <Link href={href}>
                                <ArrowUpRight className="size-3.5" />
                                Vai all&apos;entità
                              </Link>
                            </DropdownMenuItem>
                          ) : null}
                          {f.canDelete ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setDeleteTarget(f)}
                              >
                                <Trash2 className="size-3.5" />
                                Elimina
                              </DropdownMenuItem>
                            </>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">{total} file in totale.</p>
        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          basePath={basePath}
          searchParams={searchParams}
        />
      </div>

      <FilePreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        file={previewFile}
        files={files}
      />

      {shareTarget ? (
        <ShareDialog
          key={shareTarget.id}
          clients={[]}
          sourceFile={{ id: shareTarget.id, fileName: shareTarget.fileName }}
          open
          onOpenChange={(next) => {
            if (!next) setShareTarget(null);
          }}
        />
      ) : null}

      {moveTarget ? (
        <MoveFileDialog
          file={moveTarget}
          folders={folders}
          open
          onOpenChange={(next) => {
            if (!next) setMoveTarget(null);
          }}
        />
      ) : null}

      <ResponsiveModal
        open={renameTarget !== null}
        onOpenChange={(next) => {
          if (!next) setRenameTarget(null);
        }}
        title="Rinomina file"
        description="Cambia solo il nome mostrato: il file sullo storage resta lo stesso."
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId="file-rename-form"
            submitLabel="Salva"
            pendingLabel="Salvataggio…"
            pending={pending}
            disabled={renameValue.trim().length === 0}
            onCancel={() => setRenameTarget(null)}
          />
        }
      >
        <form
          id="file-rename-form"
          onSubmit={(e) => {
            e.preventDefault();
            submitRename();
          }}
        >
          <Input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
          />
        </form>
      </ResponsiveModal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={`Eliminare «${deleteTarget?.fileName}»?`}
        description="Il file verrà eliminato definitivamente dallo storage. L'operazione non è reversibile."
        pending={pending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
