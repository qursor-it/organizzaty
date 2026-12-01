"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleDashed, MoreHorizontal, Trash2, UserPlus } from "lucide-react";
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
  deleteSubmissionAction,
  markSubmissionReviewedAction,
  type ShareActionState,
} from "./actions";
import { AssignClientDialog } from "./assign-client-dialog";
import type { ReceivedRowData } from "./received-table";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";

/**
 * Kebab di riga dell'inbox: assegna a un cliente, presa in carico nei due
 * versi, elimina. Stessa forma del menu delle condivisioni — dropdown
 * `modal={false}` con i dialog tenuti da questo stato, così chiudere il menu
 * non li smonta.
 *
 * Senza `canManage` non resta nessuna voce (qui non c'è un gesto di sola
 * lettura): il menu non si disegna proprio. È una cortesia, non il controllo —
 * ogni verbo passa da un service che richiede `canManageFileShares`.
 */
export function ReceivedRowActions({
  row,
  clients,
  canManage,
}: {
  row: ReceivedRowData;
  clients: { id: string; name: string }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignKey, setAssignKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!canManage) return null;

  function toggleReviewed() {
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", row.id);
      formData.set("reviewed", row.reviewed ? "false" : "true");
      const res = await markSubmissionReviewedAction({} as ShareActionState, formData);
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
        await deleteSubmissionAction(formData);
      } catch {
        toast.error("Eliminazione non riuscita");
        return;
      }
      toast.success("Invio eliminato");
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
            aria-label={`Azioni: invio di ${row.uploaderName}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {/* Solo gli invii arrivati da una richiesta generica: quelli di un
              link già legato a un cliente nascono assegnati. */}
          {row.clientId === null ? (
            <DropdownMenuItem
              onSelect={() => {
                setAssignKey((k) => k + 1);
                setAssignOpen(true);
              }}
            >
              <UserPlus className="size-3.5" />
              Assegna a cliente
            </DropdownMenuItem>
          ) : null}

          <DropdownMenuItem disabled={pending} onSelect={() => toggleReviewed()}>
            {row.reviewed ? (
              <CircleDashed className="size-3.5" />
            ) : (
              <CircleCheck className="size-3.5" />
            )}
            {row.reviewed ? "Segna da gestire" : "Segna gestito"}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-3.5" />
            Elimina
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {row.clientId === null ? (
        <AssignClientDialog
          key={assignKey}
          submissionId={row.id}
          uploaderName={row.uploaderName}
          clients={clients}
          open={assignOpen}
          onOpenChange={setAssignOpen}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Eliminare l'invio di «${row.uploaderName}»?`}
        description={
          <>
            {row.files.length === 0
              ? "L'invio sparisce dall'inbox."
              : row.files.length === 1
                ? "Il file ricevuto viene eliminato definitivamente dallo storage."
                : `Tutti e ${row.files.length} i file ricevuti vengono eliminati definitivamente dallo storage.`}{" "}
            L&apos;operazione non è reversibile.
          </>
        }
        pending={pending}
        onConfirm={doDelete}
      />
    </>
  );
}
