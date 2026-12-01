"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, CircleDashed, Equal, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { initials, userAvatarStyle, userColor } from "@/lib/user-color";
import {
  PRIORITY_ICON,
  SOFT_TONE_CLASS,
  statusLabel,
  statusOptions,
  statusTone,
  TASK_TYPE_ICON,
  TONE_TEXT_CLASS,
} from "@/lib/status-badge";
import { isTaskClosed } from "@/lib/task-status";
import { cn } from "@/lib/utils";

/**
 * Riga task condivisa in stile backlog Jira: componente
 * presentazionale guidato da callback — nessuna Server Action o accesso dati
 * qui dentro. Le pagine mappano i loro dati su TaskRowData e passano onPatch
 * per l'edit inline (stato/priorità/assegnatario, salvataggio immediato).
 */

export interface TaskRowData {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  isPrivate: boolean;
  assignedToId: string | null;
  assigneeName: string | null;
  clientName: string | null;
  projectName: string | null;
  /**
   * Colonna kanban in cui si trova il task. Se valorizzata prende il posto
   * dell'etichetta generica nello chip di stato: "In test" è il nome che gli
   * ha dato chi usa la board, `in_progress` è solo lo stato a cui la colonna è
   * mappata. Le righe modificabili mostrano comunque l'etichetta generica,
   * perché lì lo chip è il controllo che cambia stato.
   */
  columnName?: string | null;
}

export type TaskRowPatch = {
  status?: string;
  priority?: string;
  /** null = rimuovi assegnatario. */
  assignedToId?: string | null;
};

const STATUS_CHOICES = statusOptions("task", ["archived"]);
const PRIORITY_CHOICES = statusOptions("priority");
const TASK_TYPE_CHOICES = statusOptions("taskType");

/** Etichetta neutra per cliente/progetto: badge outline, stile riferimento. */
export function EntityChip({ name }: { name: string }) {
  return (
    <Badge
      variant="outline"
      className="max-w-32 shrink-0 truncate rounded-[6px] text-xs font-medium text-muted-foreground"
      title={name}
    >
      {name}
    </Badge>
  );
}

/** Menu a comparsa condiviso dai tre picker: lista verticale di opzioni. */
function PickerContent({
  children,
  width = "w-44",
}: {
  children: React.ReactNode;
  width?: string;
}) {
  return (
    <PopoverContent className={cn("p-1", width)} align="end">
      <div className="flex flex-col gap-0.5">{children}</div>
    </PopoverContent>
  );
}

const pickerItem =
  "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted";

/**
 * Pastiglia di stato. Il testo è separato dal tono perché la stessa pastiglia
 * serve anche a mostrare la colonna kanban: parole della board, colori dello
 * stato a cui la colonna è mappata.
 */
export function StatusChip({
  label,
  status,
  children,
  title,
}: {
  label: string;
  /** Stato da cui prendere il colore (non per forza quello scritto sopra). */
  status: string;
  children?: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 text-xs font-medium",
        SOFT_TONE_CLASS[statusTone("task", status)],
      )}
    >
      <span className="max-w-28 truncate">{label}</span>
      {children}
    </span>
  );
}

export function StatusPicker({
  value,
  onSelect,
}: {
  value: string;
  onSelect?: (status: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const chip = (
    <StatusChip label={statusLabel("task", value)} status={value}>
      {onSelect ? <ChevronDown className="h-3 w-3" /> : null}
    </StatusChip>
  );
  if (!onSelect) return chip;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Cambia stato: ${statusLabel("task", value)}`}>
          {chip}
        </button>
      </PopoverTrigger>
      <PickerContent>
        {STATUS_CHOICES.map((s) => (
          <button
            key={s.value}
            type="button"
            className={cn(pickerItem, s.value === value && "bg-primary/10 font-medium")}
            onClick={() => {
              onSelect(s.value);
              setOpen(false);
            }}
          >
            <span
              className={cn(
                "rounded-sm border px-1.5 py-0.5 text-xs font-medium",
                SOFT_TONE_CLASS[statusTone("task", s.value)],
              )}
            >
              {s.label}
            </span>
          </button>
        ))}
      </PickerContent>
    </Popover>
  );
}

export function PriorityPicker({
  value,
  onSelect,
  showLabel = false,
}: {
  value: string;
  onSelect?: (priority: string) => void;
  /** Mostra il testo della priorità accanto all'icona (stile tabella). */
  showLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const Icon = PRIORITY_ICON[value] ?? Equal;
  const className = TONE_TEXT_CLASS[statusTone("priority", value)];
  const label = statusLabel("priority", value);
  if (!onSelect) {
    return (
      <span className={cn("flex shrink-0 items-center gap-1.5", !showLabel && className)}>
        <Icon
          className={cn("h-4 w-4 shrink-0", showLabel ? "text-muted-foreground" : className)}
          aria-label={`Priorità: ${label}`}
        />
        {showLabel ? <span className="text-sm text-foreground">{label}</span> : null}
      </span>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Priorità: ${label}`}
          title={`Priorità: ${label}`}
          // Sfondo accent all'hover (stesso trattamento dei bottoni ghost):
          // l'icona è già colorata, quindi un hover solo-colore non si vedrebbe
          // e il picker sembrerebbe un indicatore statico.
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded transition-colors hover:bg-accent dark:hover:bg-accent/50",
            showLabel ? "h-6 px-1" : "h-6 w-6 justify-center",
          )}
        >
          <Icon className={cn("h-4 w-4 shrink-0", showLabel ? "text-muted-foreground" : className)} />
          {showLabel ? <span className="text-sm text-foreground">{label}</span> : null}
        </button>
      </PopoverTrigger>
      <PickerContent width="w-36">
        {PRIORITY_CHOICES.map((p) => {
          const PIcon = PRIORITY_ICON[p.value] ?? Equal;
          const pClassName = TONE_TEXT_CLASS[statusTone("priority", p.value)];
          return (
            <button
              key={p.value}
              type="button"
              className={cn(pickerItem, p.value === value && "bg-primary/10 font-medium")}
              onClick={() => {
                onSelect(p.value);
                setOpen(false);
              }}
            >
              <PIcon className={cn("h-4 w-4", pClassName)} />
              {p.label}
            </button>
          );
        })}
      </PickerContent>
    </Popover>
  );
}

export function TypePicker({
  value,
  onSelect,
}: {
  value: string | null;
  onSelect?: (type: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const Icon = value ? (TASK_TYPE_ICON[value] ?? CircleDashed) : CircleDashed;
  const label = value ? statusLabel("taskType", value) : "Nessun tipo";
  const className = value
    ? TONE_TEXT_CLASS[statusTone("taskType", value)]
    : "text-muted-foreground";
  if (!onSelect) {
    return (
      <span className={cn("flex shrink-0 items-center gap-1.5", className)}>
        <Icon className="h-4 w-4 shrink-0" aria-label={`Tipo: ${label}`} />
      </span>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Tipo: ${label}`}
          title={`Tipo: ${label}`}
          // Stesso hover del PriorityPicker: vedi commento lì.
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-accent dark:hover:bg-accent/50"
        >
          <Icon className={cn("h-4 w-4 shrink-0", className)} />
        </button>
      </PopoverTrigger>
      <PickerContent width="w-36">
        <button
          type="button"
          className={cn(pickerItem, "text-muted-foreground", value === null && "bg-primary/10 font-medium")}
          onClick={() => {
            onSelect(null);
            setOpen(false);
          }}
        >
          <CircleDashed className="h-4 w-4" />
          Nessuno
        </button>
        {TASK_TYPE_CHOICES.map((t) => {
          const TIcon = TASK_TYPE_ICON[t.value] ?? CircleDashed;
          const tClassName = TONE_TEXT_CLASS[statusTone("taskType", t.value)];
          return (
            <button
              key={t.value}
              type="button"
              className={cn(pickerItem, t.value === value && "bg-primary/10 font-medium")}
              onClick={() => {
                onSelect(t.value);
                setOpen(false);
              }}
            >
              <TIcon className={cn("h-4 w-4", tClassName)} />
              {t.label}
            </button>
          );
        })}
      </PickerContent>
    </Popover>
  );
}

/**
 * Avatar a iniziali colorate, formato compatto (20px, ≤24px → text-micro)
 * per liste dense come le opzioni di un Combobox. Senza utente: cerchio
 * tratteggiato, stesso trattamento del face "Non assegnato" di AssigneePicker.
 */
export function UserAvatar({
  userId,
  name,
}: {
  userId: string | null;
  name: string | null;
}) {
  if (!userId || !name) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-dashed text-micro text-muted-foreground">
        —
      </span>
    );
  }
  return (
    <span
      style={userAvatarStyle(userId)}
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-micro font-semibold"
    >
      {initials(name)}
    </span>
  );
}

export function AssigneePicker({
  assignedToId,
  assigneeName,
  users,
  onSelect,
}: {
  assignedToId: string | null;
  assigneeName: string | null;
  users: { id: string; name: string }[];
  onSelect?: (userId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const color = assignedToId ? userColor(assignedToId) : null;
  const face = assigneeName ? (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-micro font-semibold"
      style={color ? { backgroundColor: `${color}33`, color } : undefined}
      title={assigneeName}
      aria-label={`Assegnato a ${assigneeName}`}
    >
      {initials(assigneeName)}
    </span>
  ) : (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-dashed text-micro text-muted-foreground"
      title="Non assegnato"
      aria-label="Non assegnato"
    >
      —
    </span>
  );
  if (!onSelect) return face;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={assigneeName ? `Assegnato a ${assigneeName}` : "Assegna task"}
          className="rounded-full transition-colors hover:ring-2 hover:ring-primary/30"
        >
          {face}
        </button>
      </PopoverTrigger>
      <PickerContent width="w-48">
        <button
          type="button"
          className={cn(pickerItem, "text-muted-foreground")}
          onClick={() => {
            onSelect(null);
            setOpen(false);
          }}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs">—</span>
          Nessuno
        </button>
        {users.map((u) => (
          <button
            key={u.id}
            type="button"
            className={cn(pickerItem, assignedToId === u.id && "bg-primary/10 font-medium")}
            onClick={() => {
              onSelect(u.id);
              setOpen(false);
            }}
          >
            <span
              style={userAvatarStyle(u.id)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
            >
              {initials(u.name)}
            </span>
            <span className="truncate">{u.name}</span>
          </button>
        ))}
      </PickerContent>
    </Popover>
  );
}

export function TaskListRow({
  task,
  href,
  onOpen,
  users = [],
  onPatch,
  showStatus = true,
  showPriorityLabel = false,
  meta,
  actions,
}: {
  task: TaskRowData;
  /** Link al dettaglio; in alternativa usare onOpen (contesti a dialog). */
  href?: string;
  onOpen?: (task: TaskRowData) => void;
  /** Utenti selezionabili nel popover assegnatario. */
  users?: { id: string; name: string }[];
  /** Se assente la riga è read-only (indicatori statici, niente popover). */
  onPatch?: (taskId: string, patch: TaskRowPatch) => void;
  /** False per nascondere il chip stato (es. archivi: sono tutti completati). */
  showStatus?: boolean;
  /** Mostra il testo della priorità accanto all'icona (stile tabella con colonne). */
  showPriorityLabel?: boolean;
  /** Testo attenuato prima dei controlli (es. date archivio). */
  meta?: React.ReactNode;
  /** Slot azioni a fine riga (elimina, riapri…). */
  actions?: React.ReactNode;
}) {
  const router = useRouter();
  // Stato chiuso = titolo barrato, come le righe completate del backlog Jira.
  const closed = isTaskClosed(task.status);
  const titleClass = "min-w-0 truncate text-sm font-medium";
  // Tutta la riga è cliccabile per aprire il task (come nel backlog Jira);
  // titolo e controlli interattivi fermano la propagazione per non aprire due
  // volte o durante un edit inline.
  const openRow = href
    ? () => router.push(href)
    : onOpen
      ? () => onOpen(task)
      : undefined;
  return (
    <div
      data-task-id={task.id}
      onClick={openRow}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 transition-colors hover:bg-muted/40",
        openRow && "cursor-pointer",
      )}
    >
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-2">
        {task.isPrivate ? (
          <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Privato" />
        ) : null}
        {task.code ? (
          <span
            className={cn(
              "shrink-0 font-mono text-xs font-medium text-muted-foreground",
              closed && "line-through opacity-60",
            )}
          >
            {task.code}
          </span>
        ) : null}
        {href ? (
          <Link
            href={href}
            onClick={(e) => e.stopPropagation()}
            className={titleClass}
          >
            {task.title}
          </Link>
        ) : onOpen ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(task);
            }}
            className={cn(titleClass, "text-left")}
          >
            {task.title}
          </button>
        ) : (
          <span className={titleClass}>{task.title}</span>
        )}
        {task.clientName ? <EntityChip name={task.clientName} /> : null}
        {task.projectName ? <EntityChip name={task.projectName} /> : null}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {meta ? (
          <span className="text-xs tabular-nums text-muted-foreground">{meta}</span>
        ) : null}
        <div
          className="flex shrink-0 items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {showStatus ? (
            task.columnName && !onPatch ? (
              <StatusChip
                label={task.columnName}
                status={task.status}
                title={`Colonna: ${task.columnName}`}
              />
            ) : (
              <StatusPicker
                value={task.status}
                onSelect={onPatch ? (s) => onPatch(task.id, { status: s }) : undefined}
              />
            )
          ) : null}
          <PriorityPicker
            value={task.priority}
            onSelect={onPatch ? (p) => onPatch(task.id, { priority: p }) : undefined}
            showLabel={showPriorityLabel}
          />
          <AssigneePicker
            assignedToId={task.assignedToId}
            assigneeName={task.assigneeName}
            users={users}
            onSelect={onPatch ? (id) => onPatch(task.id, { assignedToId: id }) : undefined}
          />
          {actions}
        </div>
      </div>
    </div>
  );
}

/** Intestazione di colonna opzionale (stile tabella), stessa griglia flex delle righe. */
export function TaskListHeader({
  showStatus = true,
  showPriorityLabel = false,
}: {
  showStatus?: boolean;
  showPriorityLabel?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2 text-xs font-medium text-muted-foreground">
      <div className="min-w-0 flex-1 basis-60">Titolo</div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {showStatus ? <span className="w-[74px]">Stato</span> : null}
        <span className={showPriorityLabel ? "w-14" : "w-6 text-center"}>Priorità</span>
        <span className="w-6 text-center">Ass.</span>
      </div>
    </div>
  );
}

/** Contenitore delle righe: bordo arrotondato, intestazione opzionale, divisori tra le righe. */
export function TaskList({
  header,
  children,
}: {
  header?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border">
      {header}
      <div className="divide-y">{children}</div>
    </div>
  );
}
