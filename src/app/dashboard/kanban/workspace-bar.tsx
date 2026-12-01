"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { cn } from "@/lib/utils";
import { lastWorkspaceCookie, LAST_WORKSPACE_MAX_AGE } from "./last-workspace";
import {
  createWorkspaceAction,
  deleteWorkspaceAction,
  updateWorkspaceAction,
  type WorkspaceActionState,
} from "./workspace-actions";

interface WorkspaceRef {
  id: string;
  name: string;
  key: string | null;
}

interface WorkspaceBarProps {
  workspaces: WorkspaceRef[];
  selectedId: string | null;
  /** In modalità personale la checkbox "Privato" è preselezionata e nascosta. */
  personal: boolean;
  basePath: string; // "/dashboard/kanban" | "/dashboard/kanban-personale"
  /** Contenuto renderizzato in fondo a destra, sulla stessa riga degli spazi di lavoro. */
  right?: React.ReactNode;
}

const INIT: WorkspaceActionState = {};

function deriveKey(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9 ]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return (words[0] ?? "").slice(0, 5).toUpperCase();
  return words
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 5);
}

export function WorkspaceBar({
  workspaces,
  selectedId,
  personal,
  basePath,
  right,
}: WorkspaceBarProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const hrefFor = (id: string) => `${basePath}?workspace=${id}`;

  /**
   * Ricorda l'ultimo workspace aperto in un cookie: lo legge il server, che
   * così rende già la board giusta alla prima richiesta. Prima il ricordo
   * stava in localStorage e la pagina doveva navigare una seconda volta dopo
   * il mount — quel secondo giro era l'attesa che si vedeva all'apertura.
   */
  function remember(id: string) {
    document.cookie = `${lastWorkspaceCookie(personal)}=${encodeURIComponent(id)}; path=/; max-age=${LAST_WORKSPACE_MAX_AGE}; samesite=lax`;
  }

  // Workspace su cui si sta navigando: dà un riscontro immediato al click,
  // che altrimenti resterebbe muto per tutto il round-trip RSC. Si azzera da
  // sé quando arriva la nuova pagina (cambia `selectedId`).
  const [pendingId, setPendingId] = useState<string | null>(null);
  useEffect(() => setPendingId(null), [selectedId]);

  // Il ripristino lo fa il server leggendo il cookie: qui resta solo da
  // annotare quale board si sta guardando adesso.
  useEffect(() => {
    if (selectedId) remember(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Crea workspace
  const [createState, createAction, createPending] = useFormAction(
    createWorkspaceAction,
    INIT,
  );
  const [showCreate, setShowCreate] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const createInputRef = useRef<HTMLInputElement>(null);

  // Dopo creazione riuscita → naviga al nuovo workspace e resetta il form.
  useEffect(() => {
    if (createState.workspaceId) {
      setShowCreate(false);
      setKeyDraft("");
      startTransition(() => {
        router.push(`${basePath}?workspace=${createState.workspaceId}`);
      });
    }
  }, [createState.workspaceId, basePath, router]);

  // Focus automatico sull'input di creazione.
  useEffect(() => {
    if (showCreate) createInputRef.current?.focus();
  }, [showCreate]);

  return (
    <div className="flex items-start justify-between gap-3 border-b pb-3 mb-4">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
      {workspaces.map((ws) => {
        const active = selectedId === ws.id;
        return (
        <div
          key={ws.id}
          data-workspace-drop={ws.id}
          className={cn(
            "flex items-stretch rounded-md text-sm transition-colors",
            active
              ? "bg-muted font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          {/* Link (non button): Next prescarica la board degli altri workspace,
              così il cambio è pressoché immediato invece di partire da zero ad
              ogni click. In più valgono le semantiche native del browser
              (nuova scheda, copia link). Il padding sta sul link perché tutta
              la pillola sia cliccabile; il div esterno resta il drop target
              del drag. */}
          <Link
            href={hrefFor(ws.id)}
            prefetch
            aria-current={active ? "page" : undefined}
            onClick={() => {
              remember(ws.id);
              if (!active) setPendingId(ws.id);
            }}
            className={cn(
              "px-2.5 py-1.5 font-medium transition-opacity",
              pendingId === ws.id && "opacity-50",
            )}
          >
            {ws.name}
          </Link>
        </div>
        );
      })}

      {/* ── Crea workspace ── */}
      {showCreate ? (
        <form action={createAction} className="flex items-center gap-1">
          {/* In modalità personale il workspace è sempre privato. */}
          <input type="hidden" name="isPrivate" value={personal ? "on" : ""} />
          <Input
            ref={createInputRef}
            name="name"
            placeholder="Nome workspace…"
            className="h-8 w-44 text-sm"
            aria-label="Nome nuovo workspace"
            onChange={(e) => setKeyDraft(deriveKey(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setShowCreate(false); setKeyDraft(""); }
            }}
          />
          <Input
            name="key"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
            placeholder="KEY"
            className="h-8 w-16 text-sm font-mono uppercase"
            aria-label="Codice workspace (es. HUB)"
            title="Prefisso breve per i codici task (es. HUB → HUB-1, HUB-2…)"
          />
          <Button type="submit" size="sm" variant="outline" className="h-8 text-xs" disabled={createPending}>
            {createPending ? "…" : "Crea"}
          </Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setShowCreate(false); setKeyDraft(""); }}>
            <X className="h-3.5 w-3.5" />
          </Button>
          {createState.error ? (
            <span className="text-xs text-destructive">{createState.error}</span>
          ) : null}
        </form>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowCreate(true)}
        >
          <Plus className="h-3.5 w-3.5" />
          Crea workspace
        </Button>
      )}
      </div>
      {right ? <div className="min-w-0 shrink">{right}</div> : null}
    </div>
  );
}

/**
 * Controlli rinomina/elimina per il workspace corrente.
 * Da embeddare nell'header della board con `key={workspaceId}`: al cambio
 * board il componente si rimonta, così popover aperto e bozze non
 * sopravvivono mai al workspace precedente (bug "resto in edit").
 */
export function WorkspaceControls({
  workspaceId,
  workspaceName,
  workspaceKey,
  basePath,
  canEdit = true,
}: {
  workspaceId: string;
  workspaceName: string;
  workspaceKey: string | null;
  basePath: string;
  /** Mostra il menu rinomina/elimina solo se l'utente può modificare il workspace. */
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [renameState, renameAction, renamePending] = useFormAction(updateWorkspaceAction, {} as WorkspaceActionState);
  const [renameOpen, setRenameOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePending, startDelete] = useTransition();
  // Per-istanza: il componente si rimonta per workspace (`key={workspaceId}`
  // in page.tsx), ma l'id deriva comunque dall'entità per non affidarsi al
  // rimontaggio.
  const formId = `workspace-rename-${workspaceId}`;

  useEffect(() => {
    if (renameState.success) setRenameOpen(false);
  }, [renameState.success]);

  function handleDelete() {
    startDelete(async () => {
      const fd = new FormData();
      fd.set("id", workspaceId);
      const result = await deleteWorkspaceAction({} as WorkspaceActionState, fd);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Workspace eliminato");
      setConfirmDelete(false);
      router.push(basePath);
    });
  }

  if (!canEdit) return null;

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground"
            aria-label="Gestisci workspace"
            title="Gestisci workspace"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
            <Pencil className="size-3.5" />
            Rinomina
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash2 className="size-3.5" />
            Elimina spazio
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ResponsiveModal
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title="Rinomina workspace"
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pendingLabel="Salvataggio…"
            pending={renamePending}
            onCancel={() => setRenameOpen(false)}
            error={renameState.error}
          />
        }
      >
        <form id={formId} action={renameAction} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={workspaceId} />
          <div className="flex gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor={`ws-name-${workspaceId}`}>Nome</Label>
              <Input
                id={`ws-name-${workspaceId}`}
                name="name"
                autoFocus
                defaultValue={workspaceName}
                aria-label="Nome workspace"
              />
            </div>
            <div className="w-24 shrink-0 space-y-1.5">
              <Label htmlFor={`ws-key-${workspaceId}`}>Codice</Label>
              <Input
                id={`ws-key-${workspaceId}`}
                name="key"
                defaultValue={workspaceKey ?? ""}
                placeholder="KEY"
                className="font-mono uppercase"
                aria-label="Codice workspace"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Il codice è il prefisso dei codici task di questo workspace (es. HUB → HUB-1, HUB-2…).
          </p>
        </form>
      </ResponsiveModal>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare «{workspaceName}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Il workspace verrà eliminato. I task al suo interno non vengono cancellati: verrai
              reindirizzato alla board principale.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletePending}
              onClick={(event) => {
                event.preventDefault();
                handleDelete();
              }}
            >
              {deletePending ? "Eliminazione…" : "Elimina"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
