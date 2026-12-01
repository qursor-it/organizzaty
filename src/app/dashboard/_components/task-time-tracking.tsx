"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";

export interface TimeEntryView {
  id: string;
  minutes: number;
  note: string | null;
  workedAt: Date;
  userName: string | null;
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h ? `${h}h ` : ""}${m}m`;
}

const FORM_ID = "task-time-tracking-form";

/**
 * Riga "Tracciamento temporale" (sotto Ore stimate nei Dettagli): apre un
 * dialog con totale + progress bar rispetto alle ore stimate, e form
 * completo (ore/minuti/data/nota). Stessa esperienza su pagina task e
 * modal kanban.
 */
export function TaskTimeTrackingButton({
  taskId,
  entries,
  estimatedHours,
  addAction,
  onRecorded,
}: {
  taskId: string;
  entries: TimeEntryView[];
  estimatedHours: number | null;
  addAction: (
    prev: { error?: string; success?: string },
    formData: FormData,
  ) => Promise<{ error?: string; success?: string }>;
  /**
   * Chi rende questo pulsante dentro un contenitore con dati in stato client
   * (il modal della kanban) lo usa per ricaricarli: lì `router.refresh()` da
   * solo non aggiorna il totale, che arriva da un payload già caricato.
   */
  onRecorded?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState("0");
  const [mins, setMins] = useState("0");
  const [workedAt, setWorkedAt] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [adding, startAdd] = useTransition();

  const totalMinutes = entries.reduce((s, e) => s + e.minutes, 0);
  // Senza ore stimate non c'è un target: la barra resta comunque visibile,
  // piena, come indicatore del tempo registrato invece che di un rapporto —
  // ma solo se c'è già qualcosa da mostrare (tempo tracciato o una stima).
  const showProgress = totalMinutes > 0 || !!estimatedHours;
  const progressPct = estimatedHours
    ? Math.min((totalMinutes / 60 / estimatedHours) * 100, 100)
    : 100;

  function handleAdd() {
    const fd = new FormData();
    fd.set("taskId", taskId);
    fd.set("hours", hours);
    fd.set("minutes", mins);
    fd.set("workedAt", workedAt);
    fd.set("note", note);
    startAdd(async () => {
      const result = await addAction({}, fd);
      if (result.success) {
        toast.success("Tempo registrato");
        setHours("0");
        setMins("0");
        setNote("");
        onRecorded?.();
        router.refresh();
      } else {
        toast.error(result.error ?? "Errore");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-8 w-full items-center rounded px-2 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {totalMinutes > 0 ? (
          fmtDuration(totalMinutes)
        ) : (
          <span className="text-xs">Nessun tempo tracciato</span>
        )}
      </button>

      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Tracciamento temporale"
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Aggiungi"
            pendingLabel="Aggiungo…"
            pending={adding}
            onCancel={() => setOpen(false)}
          />
        }
      >
        {showProgress ? (
          <div className="rounded-md bg-muted/40 px-3 py-2">
            <span className="text-xl font-semibold">{fmtDuration(totalMinutes)}</span>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
              <span>{fmtDuration(totalMinutes)} tracciate</span>
              {estimatedHours ? <span>{estimatedHours}h stimate</span> : null}
            </div>
          </div>
        ) : null}

        {/* Niente `action` server: `handleAdd` costruisce da sé la FormData e
            chiama la server action via useTransition. Il form serve solo ad
            agganciare il submit del footer (fuori dal <form>) tramite id. */}
        <form
          id={FORM_ID}
          onSubmit={(e) => {
            e.preventDefault();
            handleAdd();
          }}
          className={showProgress ? "mt-3 space-y-3 rounded-md border p-4" : "space-y-3 rounded-md border p-4"}
        >
          <p className="text-xs font-medium text-muted-foreground">Registra tempo</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="time-tracking-hours" className="text-xs">Ore</Label>
              <Input
                id="time-tracking-hours"
                type="number"
                min={0}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="time-tracking-minutes" className="text-xs">Minuti</Label>
              <Input
                id="time-tracking-minutes"
                type="number"
                min={0}
                max={59}
                value={mins}
                onChange={(e) => setMins(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="time-tracking-date" className="text-xs">Data</Label>
            <Input
              id="time-tracking-date"
              type="date"
              value={workedAt}
              onChange={(e) => setWorkedAt(e.target.value)}
              className="h-9 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="time-tracking-note" className="text-xs">Nota (opz.)</Label>
            <Input
              id="time-tracking-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-9 text-sm"
            />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
