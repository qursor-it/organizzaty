"use client";

import { useState, useTransition } from "react";
import { ArrowUpRight, Lock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { formatRome, utcToWallInput } from "@/lib/datetime";
import { RECURRENCE_PRESETS, recurrenceLabel } from "@/modules/activities/activity.recurrence";
import { cn } from "@/lib/utils";
import type { ActivityItem } from "@/modules/activities/activity.types";
import { deleteActivityAction, promoteToTaskAction, updateActivityAction } from "./actions";
import { PRIORITIES, PRIORITY_META, REMINDER_PRESETS, reminderFromPreset } from "./agenda";
import { PriorityCheck, TaskChip } from "./activity-rows";

export interface LinkOptions {
  clients: Array<{ id: string; name: string }>;
  leads: Array<{ id: string; name: string }>;
  projects: Array<{ id: string; name: string }>;
}

const toOptions = (list: Array<{ id: string; name: string }>) => [
  { value: "", label: "Nessuno" },
  ...list.map((o) => ({ value: o.id, label: o.name })),
];

/**
 * Dettaglio modificabile di un'attività: pannello a destra su desktop, sheet
 * su mobile (lo decide il genitore). Si salva con il bottone; il cerchio in
 * alto completa subito, come nella lista.
 */
export function ActivityDetail({
  activity,
  options,
  canPromote = false,
  onClose,
}: {
  activity: ActivityItem;
  options: LinkOptions;
  canPromote?: boolean;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    title: activity.title,
    notes: activity.notes ?? "",
    dueDate: activity.dayKey ?? "",
    dueTime: activity.time ?? "",
    priority: activity.priority,
    taskRef: activity.task?.code ?? "",
    clientId: activity.clientId ?? "",
    leadId: activity.leadId ?? "",
    projectId: activity.projectId ?? "",
    recurrence: activity.recurrence ?? "",
    reminderAt: activity.reminderAt ? utcToWallInput(activity.reminderAt) : "",
  });
  const initialReminder = activity.reminderAt ? utcToWallInput(activity.reminderAt) : "";
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const save = () =>
    startTransition(async () => {
      // I collegamenti si mandano solo se cambiati: un task o cliente collegato e poi
      // cancellato non deve impedire di salvare il resto.
      // Il promemoria pure: se non lo tocchi e cambi la data, il server lo sposta con lei.
      const initial = {
        taskRef: activity.task?.code ?? "",
        clientId: activity.clientId ?? "",
        leadId: activity.leadId ?? "",
        projectId: activity.projectId ?? "",
        reminderAt: activity.reminderAt ? utcToWallInput(activity.reminderAt) : "",
      };
      const links = Object.fromEntries(
        (Object.keys(initial) as Array<keyof typeof initial>).filter((k) => form[k] !== initial[k]).map((k) => [k, form[k]]),
      );
      const res = await updateActivityAction(activity.id, {
        title: form.title,
        notes: form.notes,
        priority: form.priority,
        dueDate: form.dueDate,
        dueTime: form.dueDate ? form.dueTime : "",
        recurrence: form.recurrence,
        ...links,
      });
      if (res.ok) toast.success("Attività salvata");
      else toast.error(res.error);
    });

  const promote = () =>
    startTransition(async () => {
      const res = await promoteToTaskAction(activity.id);
      if (res.ok) toast.success(`Creato il task ${res.code}`);
      else toast.error(res.error);
    });

  const remove = () =>
    startTransition(async () => {
      const res = await deleteActivityAction(activity.id);
      if (res.ok) onClose();
      else toast.error(res.error);
    });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex items-start gap-2.5">
        <PriorityCheck activity={activity} className="mt-2.5" />
        <Textarea
          value={form.title}
          onChange={(e) => set("title", e.target.value.replace(/\n/g, " "))}
          aria-label="Titolo"
          rows={1}
          className="min-h-0 resize-none border-transparent px-1.5 py-1 text-base font-semibold shadow-none hover:border-input md:text-base"
        />
      </div>
      <Textarea
        value={form.notes}
        onChange={(e) => set("notes", e.target.value)}
        placeholder="Note"
        aria-label="Note"
        rows={3}
      />

      <div className="grid grid-cols-[88px_1fr] items-center gap-x-2 gap-y-3 text-sm">
        <span className="text-muted-foreground">Data</span>
        <Input type="date" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} aria-label="Data" />

        <span className="text-muted-foreground">Orario</span>
        <Input
          type="time"
          value={form.dueTime}
          onChange={(e) => set("dueTime", e.target.value)}
          disabled={!form.dueDate}
          aria-label="Orario"
        />

        <span className="text-muted-foreground">Ripeti</span>
        <NativeSelect value={form.recurrence} onChange={(e) => set("recurrence", e.target.value)} aria-label="Ripeti" disabled={!form.dueDate}>
          <option value="">Non si ripete</option>
          {[...new Set([...RECURRENCE_PRESETS, ...(form.recurrence ? [form.recurrence] : [])])].map((r) => (
            <option key={r} value={r}>
              {recurrenceLabel(r)}
            </option>
          ))}
        </NativeSelect>

        <span className="self-start pt-2 text-muted-foreground">Promemoria</span>
        <div className="space-y-1.5">
          <NativeSelect
            value=""
            onChange={(e) => set("reminderAt", e.target.value === "none" ? "" : (reminderFromPreset(e.target.value, form.dueDate, form.dueTime) ?? ""))}
            aria-label="Scelta rapida del promemoria"
          >
            <option value="" disabled>
              {form.reminderAt ? "Cambia…" : "Aggiungi…"}
            </option>
            {REMINDER_PRESETS.filter((p) => p.timed === !!form.dueTime).map((p) => (
              <option key={p.value} value={p.value} disabled={!form.dueDate}>
                {p.label}
              </option>
            ))}
            {form.reminderAt ? <option value="none">Nessun promemoria</option> : null}
          </NativeSelect>
          <Input
            type="datetime-local"
            value={form.reminderAt}
            onChange={(e) => set("reminderAt", e.target.value)}
            aria-label="Promemoria"
          />
          {activity.reminderSentAt && form.reminderAt === initialReminder ? (
            <p className="text-xs text-muted-foreground">Promemoria già inviato</p>
          ) : null}
        </div>

        <span className="text-muted-foreground">Priorità</span>
        <div className="flex gap-1" role="radiogroup" aria-label="Priorità">
          {PRIORITIES.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={form.priority === p}
              onClick={() => set("priority", p)}
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs",
                form.priority === p ? cn("border-current font-semibold", PRIORITY_META[p].text) : "text-muted-foreground hover:bg-muted",
              )}
            >
              {PRIORITY_META[p].label}
            </button>
          ))}
        </div>

        <span className="text-muted-foreground">Task</span>
        <Input
          value={form.taskRef}
          onChange={(e) => set("taskRef", e.target.value.toUpperCase())}
          placeholder="Codice, es. HUB-12"
          aria-label="Task collegato"
          className="font-mono"
        />

        {options.clients.length > 0 ? (
          <>
            <span className="text-muted-foreground">Cliente</span>
            <Combobox options={toOptions(options.clients)} value={form.clientId} onValueChange={(v) => set("clientId", v)} placeholder="Nessuno" aria-label="Cliente" />
          </>
        ) : null}
        {options.leads.length > 0 ? (
          <>
            <span className="text-muted-foreground">Lead</span>
            <Combobox options={toOptions(options.leads)} value={form.leadId} onValueChange={(v) => set("leadId", v)} placeholder="Nessuno" aria-label="Lead" />
          </>
        ) : null}
        {options.projects.length > 0 ? (
          <>
            <span className="text-muted-foreground">Progetto</span>
            <Combobox options={toOptions(options.projects)} value={form.projectId} onValueChange={(v) => set("projectId", v)} placeholder="Nessuno" aria-label="Progetto" />
          </>
        ) : null}
      </div>

      {!activity.taskId && canPromote ? (
        <div className="space-y-1.5 border-t pt-4">
          <Button type="button" variant="outline" size="sm" onClick={promote} disabled={pending}>
            <ArrowUpRight className="size-4" />
            Promuovi a task
          </Button>
          <p className="text-xs text-muted-foreground">
            Crea un task del team assegnato a te, con titolo, note, priorità, scadenza, cliente e progetto
            di questa attività, e lo collega qui.
          </p>
        </div>
      ) : null}

      {activity.task ? (
        <div className="space-y-1.5 border-t pt-4">
          <div className="text-xs font-semibold">Task collegato</div>
          <div className="rounded-lg border p-3 text-sm">
            <div className="flex items-center gap-2">
              <TaskChip task={activity.task} />
              <span className="truncate">{activity.task.title}</span>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Completare l&apos;attività non cambia lo stato del task.</p>
        </div>
      ) : null}

      <div className="flex items-center gap-2 border-t pt-4">
        <Button type="submit" disabled={pending || !form.title.trim()}>
          {pending ? "Salvataggio…" : "Salva"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Chiudi
        </Button>
        <Button type="button" variant="ghost" size="icon" className="ml-auto text-muted-foreground hover:text-destructive" onClick={remove} disabled={pending} aria-label="Elimina attività">
          <Trash2 className="size-4" />
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        Creata il {formatRome(activity.createdAt, { day: "numeric", month: "short" })} · visibile solo a te
        <Lock className="size-3" />
      </p>
    </form>
  );
}
