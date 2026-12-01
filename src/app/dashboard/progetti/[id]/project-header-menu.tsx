"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, MoreHorizontal, Pencil } from "lucide-react";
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
import { archiveProjectAction } from "../actions";
import { PROJECT_EDIT_OPEN } from "./project-events";

/**
 * Kebab dell'header progetto: «Modifica dati» (apre il dialog della card
 * Dettagli) e «Archivia», che prima era un bottone grande sempre in vista.
 *
 * L'archiviazione non usa `ConfirmDeleteButton` perché il trigger vive dentro
 * il menu, che alla selezione si smonta e porterebbe via l'AlertDialog: dialog
 * controllato, fuori dal menu, come nel kebab del cliente.
 */
export function ProjectHeaderMenu({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const router = useRouter();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleArchive() {
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("id", projectId);
        await archiveProjectAction(fd);
        toast.success("Progetto archiviato");
        setConfirmArchive(false);
        router.push("/dashboard/progetti");
      } catch {
        toast.error("Archiviazione non riuscita");
      }
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" writes variant="outline" size="icon-sm" aria-label="Altre azioni">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => window.dispatchEvent(new CustomEvent(PROJECT_EDIT_OPEN))}
          >
            <Pencil className="size-3.5" />
            Modifica dati
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmArchive(true)}>
            <Archive className="size-3.5" />
            Archivia
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archiviare il progetto «{projectName}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Il progetto verrà archiviato e tolto dalle liste attive. I task e i dati
              collegati restano intatti.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                handleArchive();
              }}
            >
              {pending ? "Archiviazione…" : "Archivia"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
