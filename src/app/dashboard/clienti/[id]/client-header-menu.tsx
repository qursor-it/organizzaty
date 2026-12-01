"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Trash2, UserRoundPlus } from "lucide-react";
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
import { convertClientToLeadAction, deleteClientAction } from "../actions";

/**
 * Kebab dell'header cliente: raccoglie le azioni che prima occupavano la riga
 * principale (conversione e cancellazione).
 *
 * La conversione resta un `<form action={serverAction}>` fuori dal menu e la
 * voce lo invia con `requestSubmit()`: l'action fa `redirect()` verso il lead
 * appena creato, e un submit nativo è il modo in cui Next lo gestisce senza
 * dover intercettare l'errore di navigazione a mano.
 *
 * L'eliminazione non usa `ConfirmDeleteButton` perché il suo trigger vive
 * dentro il menu: alla selezione il DropdownMenu si smonta e porterebbe via
 * l'AlertDialog prima che si apra. Stesso motivo, stesso schema del kebab
 * delle note (`note-card-menu.tsx`): dialog controllato, fuori dal menu.
 */
export function ClientHeaderMenu({
  clientId,
  clientName,
}: {
  clientId: string;
  clientName: string;
}) {
  const router = useRouter();
  const convertFormRef = useRef<HTMLFormElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleDelete() {
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("id", clientId);
        await deleteClientAction(fd);
        toast.success("Cliente eliminato");
        setConfirmDelete(false);
        router.push("/dashboard/clienti");
      } catch {
        toast.error("Eliminazione non riuscita");
      }
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            writes
            variant="outline"
            size="icon-sm"
            aria-label="Altre azioni"
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => convertFormRef.current?.requestSubmit()}>
            <UserRoundPlus className="size-3.5" />
            Converti in potenziale
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash2 className="size-3.5" />
            Elimina
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <form ref={convertFormRef} action={convertClientToLeadAction} className="hidden">
        <input type="hidden" name="id" value={clientId} />
      </form>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare «{clientName}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Il cliente verrà rimosso dalle liste e dai dettagli. I dati restano nel
              database come soft delete.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                handleDelete();
              }}
            >
              {pending ? "Eliminazione…" : "Elimina"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
