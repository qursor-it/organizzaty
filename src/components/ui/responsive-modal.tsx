"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { XIcon } from "lucide-react";
import { CLOSE_BUTTON_CLASS } from "@/components/ui/close-button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

/**
 * Guscio responsive per i modal di form: Dialog centrato su desktop, bottom
 * sheet trascinabile (vaul) su mobile, dove i target di tocco sono più larghi
 * e si chiude col drag verso il basso invece che mirando una X.
 *
 * In entrambi i casi il corpo scorre tra header e footer fissi, così il
 * bottone di conferma resta sempre raggiungibile. Le altezze sono in `dvh`
 * perché su mobile `100vh` è il viewport con la barra del browser ritirata:
 * con `vh` il footer finirebbe nascosto sotto la barra.
 *
 * Il chiamante fornisce solo titolo, contenuto e footer; il markup del form
 * (e il suo submit) resta suo. Per associare un footer fuori dal `<form>` al
 * form stesso si usa `<form id="…">` + `<button form="…">`.
 */
export function ResponsiveModal({
  open,
  onOpenChange,
  title,
  titleHidden = false,
  description,
  headerExtra,
  footer,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Nasconde visivamente il titolo (resta per gli screen reader): usato dove
   * l'header mostra già altro, es. il segmented Evento/Proposta del calendario. */
  titleHidden?: boolean;
  /** Sottotitolo esplicativo. Se il titolo è nascosto resta solo per gli
   * screen reader — Radix richiede comunque una descrizione. */
  description?: string;
  headerExtra?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Classi extra sul guscio desktop, tipicamente la larghezza
   * (`sm:max-w-2xl`). Su mobile il sheet è sempre a tutta larghezza. */
  className?: string;
}) {
  const isMobile = useIsMobile();
  const descriptionHidden = titleHidden || !description;
  const descriptionText =
    description ?? "Compila i campi e conferma in fondo alla scheda.";

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className="flex max-h-[92dvh] flex-col gap-0 p-0"
          // Niente autofocus sul primo campo all'apertura: su mobile farebbe
          // comparire subito la tastiera — stessa scelta di DialogContent
          // (vedi src/components/ui/dialog.tsx).
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="flex shrink-0 flex-col gap-3 px-5 pt-2.5 pb-0 text-left">
            <DrawerTitle
              className={
                titleHidden ? "sr-only" : "text-lg font-semibold tracking-tight"
              }
            >
              {title}
            </DrawerTitle>
            <DrawerDescription className={descriptionHidden ? "sr-only" : undefined}>
              {descriptionText}
            </DrawerDescription>
            {headerExtra}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3.5 pb-4">{children}</div>
          {footer ? (
            <div
              className="shrink-0 border-t px-5 pt-3"
              style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom, 8px))" }}
            >
              {footer}
            </div>
          ) : null}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[calc(100dvh-4rem)] flex-col gap-0 p-0 sm:max-w-lg",
          className,
        )}
      >
        {/* pr-14: titolo e tab non finiscono sotto la X. */}
        <DialogHeader className="relative shrink-0 gap-3 pt-5 pr-14 pb-0 pl-6 text-left">
          <DialogTitle className={titleHidden ? "sr-only" : undefined}>{title}</DialogTitle>
          <DialogDescription className={descriptionHidden ? "sr-only" : undefined}>
            {descriptionText}
          </DialogDescription>
          {headerExtra}
          {/* Allineata al centro della prima riga dell'intestazione (titolo o tab). */}
          <DialogClose className={cn(CLOSE_BUTTON_CLASS, "top-[22px] right-4")}>
            <XIcon />
            <span className="sr-only">Chiudi finestra</span>
          </DialogClose>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
        {footer ? <div className="shrink-0 border-t px-6 py-3.5">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Footer standard dei form dentro ResponsiveModal: su mobile un solo bottone
 * pieno a tutta larghezza (pollice), su desktop la coppia Annulla + conferma
 * allineata a destra. Il submit sta fuori dal `<form>`, quindi lo raggiunge
 * per id: il form va marcato con lo stesso `formId`.
 */
export function ModalFormFooter({
  formId,
  submitLabel,
  pendingLabel,
  pending = false,
  disabled = false,
  submitClassName,
  onCancel,
  error,
  destructiveAction,
}: {
  formId: string;
  submitLabel: string;
  /** Etichetta durante il submit (default: "Salvataggio…"). */
  pendingLabel?: string;
  pending?: boolean;
  /** Disabilita la conferma oltre che durante il submit (es. campo vuoto). */
  disabled?: boolean;
  /** Classi extra sul bottone di conferma, per i casi con un colore proprio. */
  submitClassName?: string;
  /** Mostra "Annulla" su desktop; su mobile si chiude col drag. */
  onCancel?: () => void;
  error?: string | null;
  /** Azione distruttiva opzionale (es. "Elimina"), a sinistra su desktop. */
  destructiveAction?: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const errorText = error ? (
    <p className="text-sm text-destructive">{error}</p>
  ) : null;
  const label = pending ? (pendingLabel ?? "Salvataggio…") : submitLabel;

  if (isMobile) {
    return (
      <div className="space-y-2">
        {errorText}
        <Button
          type="submit"
          form={formId}
          disabled={pending || disabled}
          className={cn("h-11 w-full text-base", submitClassName)}
        >
          {label}
        </Button>
        {destructiveAction}
      </div>
    );
  }

  return (
    <div className="flex w-full items-center gap-2">
      {destructiveAction}
      {errorText}
      <div className="flex-1" />
      {onCancel ? (
        <Button type="button" variant="ghost" onClick={onCancel}>
          Annulla
        </Button>
      ) : null}
      <Button
        type="submit"
        form={formId}
        disabled={pending || disabled}
        className={submitClassName}
      >
        {label}
      </Button>
    </div>
  );
}
