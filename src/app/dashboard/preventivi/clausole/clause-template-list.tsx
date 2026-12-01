"use client";

import { isRowOpenClick } from "@/app/dashboard/_components/link-table-row";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  archiveClauseTemplateAction,
  moveClauseTemplateAction,
  updateClauseTemplateAction,
  type ClauseTemplateState,
} from "./actions";
import { ClauseTemplateDialog } from "./clause-template-dialog";

/** Riga di libreria, già pronta per la resa (l'estratto lo calcola la pagina). */
export interface ClauseTemplateRowData {
  id: string;
  title: string;
  bodyHtml: string;
  excerpt: string;
  isActive: boolean;
}

/**
 * Riga della libreria clausole: contenuto statico più i controlli di chi può
 * gestirla (riordino, modifica, attiva/disattiva, archiviazione).
 *
 * È la pagina (server component) a costruire la lista e a passare qui una riga
 * per volta, come in costi-fissi: il client JS resta confinato alle azioni.
 */
export function ClauseTemplateRow({
  template,
  canManage,
  isFirst,
  isLast,
}: {
  template: ClauseTemplateRowData;
  canManage: boolean;
  isFirst: boolean;
  isLast: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const suRef = useRef<HTMLButtonElement>(null);
  const giuRef = useRef<HTMLButtonElement>(null);
  /** Direzione dell'ultimo spostamento chiesto, finché non si è ridato il fuoco. */
  const spostamentoRef = useRef<"up" | "down" | null>(null);

  /**
   * Il fuoco resta dove l'utente lo ha messo.
   *
   * Riordinare ricarica la lista dal server e rimette in fila le righe:
   * spostare un nodo nel DOM equivale a rimuoverlo e reinserirlo, e il browser
   * toglie il fuoco a quello che stava dentro. Da tastiera significherebbe
   * ripartire da capo a ogni pressione. Se il pulsante premuto è diventato
   * disabilitato (riga arrivata in cima o in fondo) il fuoco passa al gemello.
   */
  useEffect(() => {
    if (pending) return;
    const direzione = spostamentoRef.current;
    if (!direzione) return;
    spostamentoRef.current = null;
    const premuto = direzione === "up" ? suRef.current : giuRef.current;
    const gemello = direzione === "up" ? giuRef.current : suRef.current;
    const destinazione = premuto && !premuto.disabled ? premuto : gemello;
    destinazione?.focus();
  }, [pending]);

  function sposta(direzione: "up" | "down"): void {
    spostamentoRef.current = direzione;
    run(() => moveClauseTemplateAction(template.id, direzione));
  }

  /** Esegue una action e riallinea la pagina; l'errore resta un toast. */
  function run(
    operation: () => Promise<ClauseTemplateState>,
    onDone?: () => void,
  ): void {
    startTransition(async () => {
      const result = await operation();
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Operazione completata");
      onDone?.();
      router.refresh();
    });
  }

  function toggleActive(): void {
    const formData = new FormData();
    formData.set("id", template.id);
    formData.set("isActive", template.isActive ? "false" : "true");
    run(() => updateClauseTemplateAction({}, formData));
  }

  function archive(): void {
    const formData = new FormData();
    formData.set("id", template.id);
    run(
      () => archiveClauseTemplateAction({}, formData),
      () => setConfirmArchive(false),
    );
  }

  return (
    <>
      <div
        className={cn(
          "flex items-start gap-3 px-4 py-3",
          !template.isActive && "bg-muted/30",
          canManage && "cursor-pointer transition-colors hover:bg-muted/40",
        )}
        onClick={(e) => {
          if (canManage && isRowOpenClick(e)) setEditOpen(true);
        }}
      >
        {canManage ? (
          <div className="flex shrink-0 flex-col">
            {/* L'etichetta accessibile porta il titolo: in un elenco lungo,
                "Sposta su" da solo non dice quale clausola si sta spostando. */}
            <Button
              ref={suRef}
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Sposta «${template.title}» su`}
              title="Sposta su"
              className="text-muted-foreground"
              disabled={pending || isFirst}
              onClick={() => sposta("up")}
            >
              <ChevronUp />
            </Button>
            <Button
              ref={giuRef}
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Sposta «${template.title}» giù`}
              title="Sposta giù"
              className="text-muted-foreground"
              disabled={pending || isLast}
              onClick={() => sposta("down")}
            >
              <ChevronDown />
            </Button>
          </div>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "font-medium",
                !template.isActive && "text-muted-foreground",
              )}
            >
              {template.title}
            </span>
            {template.isActive ? null : <Badge variant="outline">disattivata</Badge>}
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
            {template.excerpt || "—"}
          </p>
        </div>

        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground"
                aria-label="Azioni clausola"
                disabled={pending}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                <Pencil className="size-3.5" />
                Modifica
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={toggleActive}>
                {template.isActive ? (
                  <>
                    <EyeOff className="size-3.5" />
                    Disattiva
                  </>
                ) : (
                  <>
                    <Eye className="size-3.5" />
                    Attiva
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setConfirmArchive(true)}
              >
                <Trash2 className="size-3.5" />
                Archivia
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {canManage ? (
        <>
          <ClauseTemplateDialog
            template={{
              id: template.id,
              title: template.title,
              bodyHtml: template.bodyHtml,
              isActive: template.isActive,
            }}
            open={editOpen}
            onOpenChange={setEditOpen}
          />

          <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Archiviare la clausola «{template.title}»?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Esce dalla libreria e non sarà più inseribile nei nuovi
                  preventivi. I preventivi che la usano non vengono toccati: ne
                  hanno una copia del testo.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Annulla</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={pending}
                  onClick={(event) => {
                    event.preventDefault();
                    archive();
                  }}
                >
                  {pending ? "Archiviazione…" : "Archivia"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </>
  );
}
