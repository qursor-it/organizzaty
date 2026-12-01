import { canManageFileShares } from "@/modules/file-shares/file-share.permissions";
import { notFound, redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { folderPathLabel } from "@/lib/folder-tree";
import { hasModuleAccess } from "@/lib/permissions";
import {
  canDeleteDirectFile,
  canMoveFile,
  canRenameFile,
  canUploadAttachment,
  canUploadDirectFile,
  canViewFileManager,
} from "@/modules/attachments/attachment.permissions";
import {
  ATTACHMENT_ENTITY_TYPES,
  DIRECT_FILE_FILTER,
  MIME_GROUPS,
  ROOT_FOLDER_FILTER,
} from "@/modules/attachments/attachment.schema";
import {
  getFileCountsByClient,
  getFileCountsByFolder,
  getStorageUsage,
  listAllFiles,
} from "@/modules/attachments/attachment.service";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canCreateFileFolder } from "@/modules/file-folders/file-folder.permissions";
import { listFileFolders } from "@/modules/file-folders/file-folder.service";
import { displayUserName } from "@/lib/user-name";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { FileBoard } from "./file-board";
import type { FileRowData } from "./file-data-table";
import type { FileLocation } from "./file-location";

const SORT_KEYS: readonly string[] = ["fileName", "fileSize", "createdAt"];
const MIME_GROUP_KEYS: readonly string[] = Object.keys(MIME_GROUPS);
const TYPE_FILTERS: readonly string[] = [...ATTACHMENT_ENTITY_TYPES, DIRECT_FILE_FILTER];

/** Numero da query string, se è un intero positivo; altrimenti il default dello schema. */
function positiveInt(value: string | undefined, max?: number): number | undefined {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return undefined;
  return max ? Math.min(n, max) : n;
}

export default async function FilePage({
  searchParams,
}: {
  searchParams: Promise<{
    folder?: string;
    view?: string;
    client?: string;
    type?: string;
    q?: string;
    mime?: string;
    sort?: string;
    dir?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canViewFileManager(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i file.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  // Ogni parametro passa da una whitelist prima di arrivare allo schema Zod del
  // service: un valore inventato nella query string deve degradare al default,
  // non far esplodere la pagina con un ZodError.
  const sort = SORT_KEYS.includes(sp.sort ?? "") ? sp.sort : undefined;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  const mimeGroup = MIME_GROUP_KEYS.includes(sp.mime ?? "") ? sp.mime : undefined;
  const typeFilter = TYPE_FILTERS.includes(sp.type ?? "") ? sp.type : undefined;

  const canManage = hasModuleAccess(actor, "attachments", "manage");
  // La Panoramica è l'unica vista che mostra lo spazio occupato: altrove le
  // aggregazioni non servono e non vale la pena pagarle.
  const isOverview = !sp.client && sp.view !== "clients" && !sp.folder && !typeFilter;

  const [allFolders, folderCounts, clientCounts, clients, users, usage, totals] =
    await Promise.all([
      listFileFolders(actor),
      getFileCountsByFolder(actor),
      getFileCountsByClient(actor),
      canReadClients(actor) ? listClientOptions(actor) : Promise.resolve([]),
      listUserOptions(actor),
      isOverview ? getStorageUsage(actor) : Promise.resolve(undefined),
      // Totale dei file visibili, per il contatore di "Tutti i file"
      // nell'albero: il totale della lista sotto riflette i filtri attivi.
      listAllFiles(actor, { pageSize: 1 }),
    ]);

  const clientNameById = Object.fromEntries(clients.map((c) => [c.id, c.name]));

  let location: FileLocation;
  if (sp.client) {
    location = {
      type: "client",
      clientId: sp.client,
      clientName: clientNameById[sp.client] ?? "—",
    };
  } else if (sp.view === "clients") {
    location = { type: "clients-index" };
  } else if (sp.folder) {
    if (sp.folder === ROOT_FOLDER_FILTER) {
      location = { type: "folder", folderId: null };
    } else {
      // `allFolders` contiene solo le cartelle EFFETTIVAMENTE raggiungibili
      // (catena di antenati inclusa): una cartella assente da qui non è
      // visibile all'attore → NotFound, per non rivelarne l'esistenza.
      if (!allFolders.some((f) => f.id === sp.folder)) notFound();
      location = { type: "folder", folderId: sp.folder };
    }
  } else if (typeFilter) {
    location = { type: "category", entityType: typeFilter };
  } else {
    location = { type: "all" };
  }

  // Mappatura location → filtri della lista. `type` resta un filtro anche
  // quando non è la location (es. dentro un cliente), così il select "Tipo"
  // della barra filtri compone con la cartella virtuale aperta.
  const result = await listAllFiles(actor, {
    q: q || undefined,
    entityType: typeFilter,
    clientId: location.type === "client" ? location.clientId : undefined,
    folderId:
      location.type === "folder"
        ? (location.folderId ?? ROOT_FOLDER_FILTER)
        : undefined,
    mimeGroup,
    sort,
    dir,
    page: positiveInt(sp.page),
    pageSize: positiveInt(sp.pageSize, 100),
  });

  const canWrite = canUploadDirectFile(actor);
  const canWriteEntityFiles = canUploadAttachment(actor);
  // Upload nella cartella virtuale di un cliente: oltre alla scrittura sugli
  // allegati serve che il cliente ESISTA e sia visibile all'attore — la mappa
  // è vuota senza clients:read (v. Promise.all sopra), e un `?client=`
  // inventato nella query string non deve offrire un upload che fallirebbe
  // nel service o, peggio, allegherebbe a un id inesistente.
  const canUploadClientFiles =
    canWriteEntityFiles &&
    location.type === "client" &&
    clientNameById[location.clientId] !== undefined;

  // Chi ha caricato, anche se disattivato; chi non e' piu' membro e' un ex membro.
  const uploaderNames = await resolveUserNames([
    ...new Set(result.items.flatMap((a) => (a.uploadedById ? [a.uploadedById] : []))),
  ]);
  const files: FileRowData[] = result.items.map((a) => {
    const isDirect = a.entityType === null;
    return {
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
      entityType: a.entityType,
      entityId: a.entityId,
      folderId: a.folderId,
      folderPath: isDirect ? folderPathLabel(allFolders, a.folderId) : null,
      uploadedByName: a.uploadedById ? displayUserName(uploaderNames.get(a.uploadedById)) : "—",
      createdAtLabel: formatRome(a.createdAt, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
      // Permessi risolti qui con i predicati del modulo: i client component
      // ricevono booleani, non regole da riapplicare. Per i file legati a
      // un'entità l'autorizzazione finale resta quella dell'entità (la verifica
      // il service): qui basta il livello di modulo per non mostrare voci che
      // fallirebbero comunque a tutti.
      canMove: isDirect && canWrite && canMoveFile(actor, a),
      canRename:
        canRenameFile(actor, a) && (isDirect ? canWrite : canWriteEntityFiles),
      canDelete: isDirect
        ? canWrite && canDeleteDirectFile(actor, a)
        : canWriteEntityFiles,
    };
  });

  // Parametri conservati da intestazioni ordinabili e paginazione.
  const tableSearchParams: Record<string, string | undefined> = {
    folder: sp.folder,
    view: sp.view,
    client: sp.client,
    type: typeFilter,
    q: q || undefined,
    mime: mimeGroup,
    sort,
    dir,
    pageSize: sp.pageSize,
  };

  return (
    <div data-full-width className="flex flex-col gap-0 md:h-[calc(100dvh-6rem)] md:min-h-0">
      <FileBoard
        location={location}
        allFolders={allFolders}
        clients={clients}
        folderCounts={folderCounts}
        clientCounts={clientCounts}
        totalFiles={totals.total}
        users={users.map((u) => ({ id: u.id, name: u.name }))}
        actorId={actor.id}
        canUpload={canWrite}
        canUploadClientFiles={canUploadClientFiles}
        canManage={canManage}
        canShare={canManageFileShares(actor)}
        canWriteFolders={canCreateFileFolder(actor)}
        canDeleteAnyFolder={hasModuleAccess(actor, "file_folders", "manage")}
        usage={usage}
        files={files}
        q={q}
        mimeGroup={mimeGroup ?? ""}
        entityTypeFilter={typeFilter ?? ""}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        tableSearchParams={tableSearchParams}
      />
    </div>
  );
}
