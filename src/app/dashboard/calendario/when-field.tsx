"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { HALF_HOUR_SLOTS, diffMinutes, formatDurationLabel } from "./time-options";

/**
 * Controllo composito data/ora per il form evento (crea/modifica): blocco
 * "quando" a righe stile Google Calendar — Inizio / Fine / Tutto il giorno,
 * separate da divisori. Un evento diventa multi-giorno semplicemente
 * scegliendo una data di fine successiva (badge "N giorni" accanto alla
 * fine); riportare la data di fine sul giorno di inizio torna a un giorno.
 * La durata di default (1h, vedi initialWhen in event-dialog.tsx) si
 * conserva quando si sposta l'inizio.
 *
 * Su desktop data e ora aprono i Popover (calendario e lista mezz'ore con
 * durate); su mobile i valori sono testo formattato da noi con un input
 * nativo invisibile sovrapposto: il tap apre il picker di sistema ma la resa
 * (formato italiano, larghezze) resta nostra.
 *
 * Contratto invariato verso il form: gli input hidden `names.start/end`
 * portano sempre la stessa stringa wall-clock "YYYY-MM-DDTHH:mm" che
 * producevano prima i <DateTimePicker>/<input type="date">, e `names.allDay`
 * è presente (valore "on") solo quando allDay è true — esattamente come la
 * checkbox nativa che sostituisce (vedi eventTimes() in actions.ts, che
 * controlla `formData.get("allDay") !== null`).
 */
export interface WhenValue {
  /** Wall-clock "YYYY-MM-DDTHH:mm" (stesso formato usato oggi nel form). */
  start: string;
  end: string;
  allDay: boolean;
}

// ---------------------------------------------------------------------------
// Helpers puri su stringhe wall-clock (nessuna conversione di fuso orario: le
// pillole di durata e le guardie ragionano sull'orario "di parete" così com'è
// scritto nella stringa, non sull'istante UTC — la conversione a UTC avviene
// solo lato server in eventTimes()). L'aritmetica passa da Date.UTC(...) solo
// come trucco per sommare/sottrarre minuti senza dipendere dal fuso del
// browser/runtime: i valori restano sempre "wall time", mai istanti reali.
// ---------------------------------------------------------------------------

interface WallParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

function parseWall(wall: string): WallParts {
  const match = WALL_RE.exec(wall);
  if (!match) {
    // Fallback difensivo (valore vuoto/malformato): non deve mai capitare
    // nell'uso reale (il chiamante fornisce sempre un default valido), ma
    // evita un crash se succede.
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate(), hh: 9, mm: 0 };
  }
  const [, y, m, d, hh, mm] = match;
  return { y: Number(y), m: Number(m), d: Number(d), hh: Number(hh), mm: Number(mm) };
}

function formatWall(p: WallParts): string {
  return `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}T${pad(p.hh)}:${pad(p.mm)}`;
}

function wallMs(p: WallParts): number {
  return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
}

function msToWall(ms: number): WallParts {
  const d = new Date(ms);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

function datePart(wall: string): string {
  return wall.slice(0, 10);
}

function timePart(wall: string): string {
  return wall.slice(11, 16);
}

function withDate(wall: string, dateStr: string): string {
  return `${dateStr}T${timePart(wall)}`;
}

function withTime(wall: string, timeStr: string): string {
  return `${datePart(wall)}T${timeStr}`;
}

/** True se inizio e fine cadono su giorni (di calendario) diversi. */
export function isMultiDay(v: WhenValue): boolean {
  return datePart(v.start) !== datePart(v.end);
}

/** Numero di giorni coperti dall'intervallo, inclusivo (stesso giorno = 1). */
export function dayCount(v: WhenValue): number {
  const s = parseWall(v.start);
  const e = parseWall(v.end);
  const startDayMs = Date.UTC(s.y, s.m - 1, s.d);
  const endDayMs = Date.UTC(e.y, e.m - 1, e.d);
  return Math.round((endDayMs - startDayMs) / DAY_MS) + 1;
}

/**
 * Torna a un singolo giorno: la data di fine diventa quella di inizio,
 * mantenendo l'ora di fine — a meno che risulti ≤ inizio, nel qual caso la
 * guardia riallinea a inizio + 1h (stesso comportamento di plusOneHour).
 */
export function collapseToSingleDay(v: WhenValue): WhenValue {
  const s = parseWall(v.start);
  const e = parseWall(v.end);
  const sameDayEnd = formatWall({ y: s.y, m: s.m, d: s.d, hh: e.hh, mm: e.mm });
  if (wallMs(parseWall(sameDayEnd)) <= wallMs(s)) {
    return { ...v, end: formatWall(msToWall(wallMs(s) + HOUR_MS)) };
  }
  return { ...v, end: sameDayEnd };
}

/**
 * Cambia l'inizio (data o ora) mantenendo la durata corrente: la fine
 * "trascina" dietro all'inizio di conseguenza. Generalizza il vecchio
 * plusOneHour di event-dialog.tsx a qualunque durata attuale (non solo
 * +1h) e funziona sia in single-day (minuti/ore) sia in multi-day (giorni).
 * Se la durata attuale non è positiva (stato incoerente) usa il default +1h.
 */
export function applyStart(v: WhenValue, newStart: string): WhenValue {
  const oldDuration = wallMs(parseWall(v.end)) - wallMs(parseWall(v.start));
  const duration = oldDuration > 0 ? oldDuration : HOUR_MS;
  const startMs = wallMs(parseWall(newStart));
  return { ...v, start: newStart, end: formatWall(msToWall(startMs + duration)) };
}

/**
 * Cambia l'ora/data di fine garantendo che resti dopo l'inizio: se il nuovo
 * valore cadrebbe prima (o uguale a) l'inizio, riallinea con la durata
 * corrente (quella prima di questa modifica) o, in mancanza, +1h.
 */
export function applyEnd(v: WhenValue, newEnd: string): WhenValue {
  const startMs = wallMs(parseWall(v.start));
  const candidateMs = wallMs(parseWall(newEnd));
  if (candidateMs > startMs) return { ...v, end: newEnd };
  const oldDuration = wallMs(parseWall(v.end)) - startMs;
  const duration = oldDuration > 0 ? oldDuration : HOUR_MS;
  return { ...v, end: formatWall(msToWall(startMs + duration)) };
}

/**
 * Applica la data di fine scelta dal DateChip in modalità multi-giorno: se la
 * data scelta coincide con (o precede) quella di inizio, ricade su
 * collapseToSingleDay — così scegliere lo stesso giorno dell'inizio torna
 * automaticamente al layout a un giorno solo.
 */
function commitEndDate(v: WhenValue, dateStr: string): WhenValue {
  const candidate: WhenValue = { ...v, end: withDate(v.end, dateStr) };
  return dateStr > datePart(v.start) ? candidate : collapseToSingleDay(candidate);
}

// ---------------------------------------------------------------------------
// Formattazione di visualizzazione (chip data desktop). Fissa (non da Intl):
// evita differenze fra versioni ICU e garantisce esattamente "ven 4 set"
// come nel mockup, indipendente dal fuso del runtime.
// ---------------------------------------------------------------------------

const WEEKDAYS_IT = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const MONTHS_IT = [
  "gen",
  "feb",
  "mar",
  "apr",
  "mag",
  "giu",
  "lug",
  "ago",
  "set",
  "ott",
  "nov",
  "dic",
];

function formatChipDate(wall: string): string {
  const p = parseWall(wall);
  const dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  return `${WEEKDAYS_IT[dow]} ${p.d} ${MONTHS_IT[p.m - 1]}`;
}

/** Come formatChipDate ma con l'anno: "gio 4 set 2026" (righe Inizio/Fine). */
function formatRowDate(wall: string): string {
  return `${formatChipDate(wall)} ${parseWall(wall).y}`;
}

/** Data locale del browser (react-day-picker) → "YYYY-MM-DD". */
function toLocalDateKey(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------
// Chip desktop (Popover) e mobile (input nativo) — stessa forma di props,
// resa diversa in base a useIsMobile() nel componente principale.
// ---------------------------------------------------------------------------

const dateChipClass =
  "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-sm font-medium text-foreground shadow-xs outline-none transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

const timeChipClass =
  "inline-flex h-[34px] shrink-0 items-center rounded-md border border-input bg-background px-3 text-sm font-medium text-foreground tabular-nums shadow-xs outline-none transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

const mobileChipClass =
  "h-11 shrink-0 appearance-none rounded-md border border-input bg-background px-3 text-base font-medium text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-calendar-picker-indicator]:opacity-70 [&::-webkit-date-and-time-value]:text-left";

/** Valore "da riga" (variante bare dei chip): testo con hover/focus a sfondo
 * muted, senza bordo — lo stile delle righe Inizio/Fine. */
const rowValueClass =
  "rounded-md px-2 py-1.5 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40";

function DesktopDateChip({
  id,
  wall,
  ariaLabel,
  onSelect,
  bare = false,
  className,
}: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (dateStr: string) => void;
  /** Variante "da riga": testo senza bordo né icona, con l'anno. */
  bare?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const p = parseWall(wall);
  // Date "locale" (non UTC): react-day-picker lavora in ore locali del
  // browser.
  const selectedDate = new Date(p.y, p.m - 1, p.d);

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel}
          className={cn(bare ? cn(rowValueClass, "text-left") : dateChipClass, className)}
        >
          {bare ? null : (
            <CalendarIcon
              className="size-[13px] shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          {bare ? formatRowDate(wall) : formatChipDate(wall)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <Calendar
          mode="single"
          selected={selectedDate}
          defaultMonth={selectedDate}
          onSelect={(d) => {
            if (!d) return;
            onSelect(toLocalDateKey(d));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function DesktopTimeChip({
  id,
  wall,
  ariaLabel,
  onSelect,
  durationFrom,
  bare = false,
  className,
}: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (time: string) => void;
  /** Se presente, ogni voce successiva mostra la durata risultante da questo
   * orario (usato solo dal TimeChip di fine, stesso giorno). */
  durationFrom?: string;
  /** Variante "da riga": testo senza bordo. */
  bare?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const current = timePart(wall);

  // Auto-scroll alla voce selezionata quando il popover si apre. Rimandato di
  // un tick: il contenuto del Popover è montato da Radix in un portal (con
  // animazione di presenza), quindi al commit dell'effetto il ref può non
  // essere ancora nel DOM visibile.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      selectedRef.current?.scrollIntoView({ block: "center" });
    }, 30);
    return () => window.clearTimeout(t);
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel}
          className={cn(bare ? cn(rowValueClass, "tabular-nums") : timeChipClass, className)}
        >
          {current}
        </button>
      </PopoverTrigger>
      <PopoverContent align={bare ? "end" : "start"} className="w-44 p-1">
        <div className="max-h-[230px] overflow-y-auto">
          {HALF_HOUR_SLOTS.map((slot) => {
            const selected = slot === current;
            const showDuration = durationFrom !== undefined && slot > durationFrom;
            return (
              <button
                key={slot}
                type="button"
                ref={selected ? selectedRef : undefined}
                onClick={() => {
                  onSelect(slot);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-sm tabular-nums outline-none hover:bg-accent focus-visible:bg-accent",
                  selected && "bg-accent font-medium",
                )}
              >
                <span>{slot}</span>
                {showDuration ? (
                  <span className="text-xs text-muted-foreground">
                    {formatDurationLabel(diffMinutes(durationFrom, slot))}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Chip mobile = input nativo (`type="date"`/`type="time"`) stilizzato: il tap
 * apre il picker di sistema (rotella iOS / material Android), il più
 * usabile su touch. Il testo mostrato dal browser è localizzato dal
 * sistema — va bene, non lo riformattiamo. `appearance-none` + reset dei
 * pseudo-elementi WebKit servono a far rispettare a Safari/Chrome mobile
 * bordo/radius/altezza del chip invece dello stile nativo di default.
 */
function MobileDateChip({
  id,
  wall,
  ariaLabel,
  onSelect,
  className,
}: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (dateStr: string) => void;
  className?: string;
}) {
  return (
    <input
      type="date"
      id={id}
      aria-label={ariaLabel}
      value={datePart(wall)}
      onChange={(e) => {
        if (e.target.value) onSelect(e.target.value);
      }}
      className={cn(mobileChipClass, className ?? "min-w-[9.5rem]")}
    />
  );
}

function MobileTimeChip({
  id,
  wall,
  ariaLabel,
  onSelect,
  className,
}: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (time: string) => void;
  className?: string;
}) {
  return (
    <input
      type="time"
      id={id}
      aria-label={ariaLabel}
      step={60}
      value={timePart(wall)}
      onChange={(e) => {
        if (e.target.value) onSelect(e.target.value);
      }}
      className={cn(
        mobileChipClass,
        "px-1 text-center tabular-nums [&::-webkit-calendar-picker-indicator]:hidden",
        className ?? "min-w-[6.5rem]",
      )}
    />
  );
}

/**
 * Valore data/ora "da riga" per mobile: mostra il testo formattato da noi
 * (formato italiano, indipendente dalla lingua del device) e ci sovrappone un
 * input nativo invisibile a tutta area — il tap apre il picker di sistema
 * (rotella iOS / material Android) senza che il browser disegni il suo box.
 * `text-base` sull'input evita lo zoom-focus di iOS Safari.
 */
function NativePickerValue({
  id,
  kind,
  wall,
  ariaLabel,
  onSelect,
  className,
  displayClassName,
}: {
  id: string;
  kind: "date" | "time";
  wall: string;
  ariaLabel: string;
  onSelect: (v: string) => void;
  className?: string;
  displayClassName?: string;
}) {
  return (
    <span className={cn("relative inline-flex min-h-11 items-center", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "truncate text-base font-medium",
          kind === "time" && "tabular-nums",
          displayClassName,
        )}
      >
        {kind === "date" ? formatRowDate(wall) : timePart(wall)}
      </span>
      <input
        type={kind}
        id={id}
        aria-label={ariaLabel}
        step={kind === "time" ? 60 : undefined}
        value={kind === "date" ? datePart(wall) : timePart(wall)}
        onChange={(e) => {
          if (e.target.value) onSelect(e.target.value);
        }}
        className="absolute inset-0 size-full appearance-none text-base opacity-0"
      />
    </span>
  );
}

/**
 * Chip data/ora riusabili fuori dal WhenField (es. gli slot candidati delle
 * proposte): scelgono da soli la resa desktop (popover) o mobile (input
 * nativo), con le stesse props. Additivi: il WhenField continua a usare
 * direttamente le varianti interne.
 */
export function DateChipInput(props: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (dateStr: string) => void;
}) {
  const isMobile = useIsMobile();
  return isMobile ? <MobileDateChip {...props} /> : <DesktopDateChip {...props} />;
}

export function TimeChipInput({
  durationFrom,
  ...props
}: {
  id: string;
  wall: string;
  ariaLabel: string;
  onSelect: (time: string) => void;
  durationFrom?: string;
}) {
  const isMobile = useIsMobile();
  if (isMobile) return <MobileTimeChip {...props} />;
  return <DesktopTimeChip {...props} durationFrom={durationFrom} />;
}

// ---------------------------------------------------------------------------
// Componente principale
// ---------------------------------------------------------------------------

export function WhenField({
  value,
  onChange,
  idPrefix,
  names,
  className,
}: {
  value: WhenValue;
  onChange: (v: WhenValue) => void;
  idPrefix: string;
  /** Nomi degli input hidden per il submit del form (default: startAt/endAt/allDay, allineati al form attuale). */
  names?: { start?: string; end?: string; allDay?: string };
  className?: string;
}) {
  const isMobile = useIsMobile();
  const multiDay = isMultiDay(value);

  const startName = names?.start ?? "startAt";
  const endName = names?.end ?? "endAt";
  const allDayName = names?.allDay ?? "allDay";

  function handleStartDate(dateStr: string) {
    onChange(applyStart(value, withDate(value.start, dateStr)));
  }
  function handleStartTime(timeStr: string) {
    onChange(applyStart(value, withTime(value.start, timeStr)));
  }
  function handleEndDate(dateStr: string) {
    onChange(commitEndDate(value, dateStr));
  }
  function handleEndTime(timeStr: string) {
    onChange(applyEnd(value, withTime(value.end, timeStr)));
  }

  const rowClass = cn("flex items-center gap-2", isMobile ? "min-h-[46px]" : "min-h-[42px]");
  const rowLabelClass = "w-11 shrink-0 text-sm text-muted-foreground";

  /** `grow=false` quando accanto alla data c'è il badge "N giorni": la data
   * si stringe sul contenuto e il badge le resta attaccato. */
  function dateControl(kind: "start" | "end", grow = true) {
    const wall = kind === "start" ? value.start : value.end;
    const onSelect = kind === "start" ? handleStartDate : handleEndDate;
    const ariaLabel = kind === "start" ? "Data di inizio" : "Data di fine";
    const id = `${idPrefix}-${kind}-date`;
    return isMobile ? (
      <NativePickerValue
        id={id}
        kind="date"
        wall={wall}
        ariaLabel={ariaLabel}
        onSelect={onSelect}
        className={cn("min-w-0", grow && "flex-1")}
      />
    ) : (
      <DesktopDateChip
        bare
        id={id}
        wall={wall}
        ariaLabel={ariaLabel}
        onSelect={onSelect}
        className={cn("-ml-2 min-w-0 truncate", grow && "flex-1")}
      />
    );
  }

  function timeControl(kind: "start" | "end") {
    const wall = kind === "start" ? value.start : value.end;
    const onSelect = kind === "start" ? handleStartTime : handleEndTime;
    const ariaLabel = kind === "start" ? "Ora di inizio" : "Ora di fine";
    const id = `${idPrefix}-${kind}-time`;
    return isMobile ? (
      <NativePickerValue
        id={id}
        kind="time"
        wall={wall}
        ariaLabel={ariaLabel}
        onSelect={onSelect}
        className="shrink-0"
      />
    ) : (
      <DesktopTimeChip
        bare
        id={id}
        wall={wall}
        ariaLabel={ariaLabel}
        onSelect={onSelect}
        durationFrom={kind === "end" && !multiDay ? timePart(value.start) : undefined}
        className="-mr-2 shrink-0"
      />
    );
  }

  return (
    <div className={className}>
      <div className="divide-y">
        <div className={rowClass}>
          <span className={rowLabelClass}>Inizio</span>
          {dateControl("start")}
          {!value.allDay ? timeControl("start") : null}
        </div>

        <div className={rowClass}>
          <span className={rowLabelClass}>Fine</span>
          {multiDay ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {dateControl("end", false)}
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {dayCount(value)} giorni
              </span>
            </div>
          ) : (
            dateControl("end")
          )}
          {!value.allDay ? timeControl("end") : null}
        </div>

        <div className="flex min-h-[46px] items-center justify-between gap-2">
          <Label
            htmlFor={`${idPrefix}-allday`}
            className={cn("font-normal", isMobile ? "text-base" : "text-sm")}
          >
            Tutto il giorno
          </Label>
          <Switch
            id={`${idPrefix}-allday`}
            checked={value.allDay}
            onCheckedChange={(next) => onChange({ ...value, allDay: next })}
          />
        </div>
      </div>

      <input type="hidden" name={startName} value={value.start} />
      <input type="hidden" name={endName} value={value.end} />
      {value.allDay ? <input type="hidden" name={allDayName} value="on" /> : null}
    </div>
  );
}
