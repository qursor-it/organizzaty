"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Copy,
  FolderOpen,
  KeyRound,
  Link2Off,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  deleteShareAction,
  restoreShareAction,
  revokeShareAction,
  type ShareActionState,
} from "./actions";
import { ShareDialog } from "./share-dialog";
import { ShareFilesDialog } from "./share-files-dialog";
import { SharePasswordDialog } from "./share-password-dialog";
import { useCopyShareLink } from "./share-public-link";
import type { ShareRowData } from "./share-table";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";

/**
 * Kebab di riga della console condivisioni: copia link, modifica, password,
 * file (solo invii), revoca/riattiva, elimina. Fotocopia del menu delle
 * cartelle file — dropdown `modal={false}` che apre dialog fratelli tenuti da
 * questo stato, così la chiusura del menu non li smonta.
 *
 * Le voci di mutazione compaiono solo con `canManage`, ma è una cortesia:
 * chi non ha il permesso viene comunque fermato dal service.
 */
export function ShareRowActions({
  row,
  clients,
  canManage,
  maxUploadBytes,
}: {
  row: ShareRowData;
  clients: { id: string; name: string }[];
  canManage: boolean;
  maxUploadBytes: number;
}) {
  const router = useRouter();
  const copyLink = useCopyShareLink(row.publicToken);

  const [editOpen, setEditOpen] = useState(false);
  // Rimonta il form di modifica a ogni apertura: senza, riaprendolo dopo un
  // "Annulla" resterebbe scritto quello che si era digitato prima.
  const [editKey, setEditKey] = useState(0);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  const revoked = row.state === "revoked";

  function toggleRevoked() {
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", row.id);
      const action = revoked ? restoreShareAction : revokeShareAction;
      const res = await action({} as ShareActionState, formData);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Fatto");
      router.refresh();
    });
  }

  function doDelete() {
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", row.id);
      try {
        await deleteShareAction(formData);
      } catch {
        toast.error("Eliminazione non riuscita");
        return;
      }
      toast.success("Condivisione eliminata");
      setConfirmDelete(false);
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Azioni: ${row.title}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => copyLink()}>
            <Copy className="size-3.5" />
            Copia link
          </DropdownMenuItem>

          {canManage ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setEditKey((k) => k + 1);
                  setEditOpen(true);
                }}
              >
                <Pencil className="size-3.5" />
                Modifica
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
                <KeyRound className="size-3.5" />
                Cambia password
              </DropdownMenuItem>
              {row.type === "download" ? (
                <DropdownMenuItem onSelect={() => setFilesOpen(true)}>
                  <FolderOpen className="size-3.5" />
                  Gestisci file
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={pending} onSelect={() => toggleRevoked()}>
                {revoked ? (
                  <RotateCcw className="size-3.5" />
                ) : (
                  <Link2Off className="size-3.5" />
                )}
                {revoked ? "Riattiva link" : "Revoca link"}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" />
                Elimina
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {canManage ? (
        <>
          <ShareDialog
            key={editKey}
            clients={clients}
            share={{
              id: row.id,
              title: row.title,
              description: row.description,
              clientId: row.clientId,
              expiresAtInput: row.expiresAtInput,
            }}
            open={editOpen}
            onOpenChange={setEditOpen}
          />

          <SharePasswordDialog
            shareId={row.id}
            shareTitle={row.title}
            open={passwordOpen}
            onOpenChange={setPasswordOpen}
          />

          {row.type === "download" ? (
            <ShareFilesDialog
              shareId={row.id}
              shareTitle={row.title}
              files={row.files}
              maxUploadBytes={maxUploadBytes}
              canManage={canManage}
              open={filesOpen}
              onOpenChange={setFilesOpen}
            />
          ) : null}

          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={`Eliminare la condivisione «${row.title}»?`}
            description="Il link smette di funzionare e i file che porta vengono cestinati. I file già ricevuti da fuori restano nell'inbox «Ricevuti»."
            pending={pending}
            onConfirm={doDelete}
          />
        </>
      ) : null}
    </>
  );
}
