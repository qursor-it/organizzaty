"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, CalendarDays, Clock, MessageSquare, Trash2, Users } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { useReadOnly } from "@/components/read-only/read-only-context";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { utcToWallInput, wallTimeToUtc } from "@/lib/datetime";
import { selectGuestEmails } from "@/lib/google-calendar-link";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { useActionToast } from "../_components/use-action-toast";
import {
  createEventAction,
  deleteEventAction,
  updateEventAction,
  type EventState,
} from "./actions";
import { googleCalendarUrl } from "./google-calendar";
import { ParticipantsField } from "./participants-field";
import { createProposalAction, type ProposalState } from "./proposte/actions";
import { ProposalQuickFields } from "./proposte/proposal-dialog";
import { emptySlots, type SlotDraft } from "./proposte/proposal-slots-fields";
import { PublicLinkDialog } from "./proposte/public-link-dialog";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { ClientField, DescriptionField, QuickRow, TitleField } from "./shared-fields";
import { SwitchRow } from "./switch-row";
import { WhenField, type WhenValue } from "./when-field";

export interface EditableEvent {
  id: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  clientId: string | null;
  participantIds: string[];
  externalGuestEmails: string[];
}

export type DialogMode =
  | { kind: "create"; start?: string }
  | { kind: "edit"; event: EditableEvent };

/** Default fine = inizio + 1h (in ora di parete Rome). */
function plusOneHour(wall: string): string {
  if (!wall) return "";
  return utcToWallInput(new Date(wallTimeToUtc(wall).getTime() + 3_600_000));
}

/** Valore iniziale del blocco "quando": lo start richiesto (click su un giorno
 * del calendario) oppure oggi alle 09:00 — le righe del WhenField mostrano
 * sempre un valore concreto, un default sensato è più rapido da correggere
 * di un campo vuoto. */
function initialWhen(initialStart: string): WhenValue {
  const start = initialStart || `${utcToWallInput(new Date()).slice(0, 10)}T09:00`;
  return { start, end: plusOneHour(start), allDay: false };
}

interface CalendarDraft {
  title: string;
  description: string;
  startRaw: string;
  endRaw: string;
  allDay: boolean;
  participantIds: string[];
  externalGuestEmails: string[];
}

/** Costruisce l'URL "quick add" di Google Calendar da un draft di form (orari
 * ancora stringhe wall-time). Stessa logica di eventTimes() in actions.ts
 * (non importabile: "use server"): qui si converte in UTC e si risolvono gli
 * invitati prima di delegare la costruzione vera e propria a googleCalendarUrl. */
function draftToGoogleCalendarUrl(
  draft: CalendarDraft,
  users: { id: string; googleCalendarEmail: string | null }[],
  detailsUrl: string | null,
): string {
  const { startRaw, endRaw, allDay } = draft;
  const startAt = allDay
    ? wallTimeToUtc(`${startRaw.slice(0, 10)}T00:00`)
    : wallTimeToUtc(startRaw);
  const endAt = allDay ? wallTimeToUtc(`${endRaw.slice(0, 10)}T23:59`) : wallTimeToUtc(endRaw);
  const guests = [
    ...selectGuestEmails(users, new Set(draft.participantIds)),
    ...draft.externalGuestEmails,
  ];
  return googleCalendarUrl({
    title: draft.title,
    description: draft.description || null,
    startAt,
    endAt,
    allDay,
    guests,
    detailsUrl,
  });
}

/** Preferenza "aggiungi/sincronizza con Google Calendar" ricordata nel
 * browser da un'apertura all'altra del dialog. Default OFF: lo storico flusso
 * chiedeva conferma dopo la creazione (mai un default deciso a priori), quindi
 * si parte spenti finché la persona non lo attiva almeno una volta. */
const GOOGLE_SYNC_STORAGE_KEY = "hub:calendario:google-sync-default";

function readStoredGoogleSyncDefault(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(GOOGLE_SYNC_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function storeGoogleSyncDefault(value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GOOGLE_SYNC_STORAGE_KEY, value ? "1" : "0");
  } catch {
    // localStorage non disponibile (es. Safari in modalità privata): il
    // default resta OFF ad ogni apertura, non bloccante.
  }
}

/**
 * Corpo "quick entry" del form evento, condiviso tra creazione e modifica:
 * titolo grande senza bordo + righe con icona (quando, cliente, partecipanti,
 * descrizione, Google Calendar) — lo specchio del quick-view.
 */
function EventQuickFields({
  idPrefix,
  clients,
  users,
  userNames,
  title,
  onTitleChange,
  when,
  onWhenChange,
  clientId,
  onClientIdChange,
  internalIds,
  onInternalIdsChange,
  externalEmails,
  onExternalEmailsChange,
  description,
  onDescriptionChange,
  googleSync,
  onGoogleSyncChange,
  googleSyncLabel,
  googleSyncSublabel,
  fixedClientId,
  fixedProjectId,
}: {
  idPrefix: string;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  userNames?: Record<string, string>;
  title: string;
  onTitleChange: (v: string) => void;
  when: WhenValue;
  onWhenChange: (v: WhenValue) => void;
  clientId: string;
  onClientIdChange: (v: string) => void;
  internalIds: Set<string>;
  onInternalIdsChange: (next: Set<string>) => void;
  externalEmails: string[];
  onExternalEmailsChange: (next: string[]) => void;
  description: string;
  onDescriptionChange: (v: string) => void;
  googleSync: boolean;
  onGoogleSyncChange: (next: boolean) => void;
  googleSyncLabel: string;
  googleSyncSublabel: string;
  /** Cliente deciso dal contesto (scheda cliente): riga nascosta, valore in un
   * hidden input — il picker non avrebbe nulla da scegliere. */
  fixedClientId?: string;
  /** Progetto deciso dal contesto (azione rapida della pagina progetto): come
   * fixedClientId, nessun picker per il progetto, solo un hidden input. */
  fixedProjectId?: string;
}) {
  const { readOnly, reason } = useReadOnly();
  return (
    <div className="space-y-4">
      <TitleField
        idPrefix={idPrefix}
        variant="bare"
        title={title}
        onTitleChange={onTitleChange}
      />

      <QuickRow icon={Clock}>
        <WhenField value={when} onChange={onWhenChange} idPrefix={idPrefix} />
      </QuickRow>

      {fixedClientId ? (
        <input type="hidden" name="clientId" value={fixedClientId} />
      ) : (
        <QuickRow icon={Building2}>
          <ClientField
            idPrefix={idPrefix}
            variant="bare"
            clientId={clientId}
            onClientIdChange={onClientIdChange}
            clients={clients}
          />
        </QuickRow>
      )}

      {fixedProjectId ? (
        <input type="hidden" name="projectId" value={fixedProjectId} />
      ) : null}

      <QuickRow icon={Users}>
        <ParticipantsField
          idPrefix={idPrefix}
          users={users}
          names={userNames}
          participantIds={Array.from(internalIds)}
          onParticipantIdsChange={(ids) => onInternalIdsChange(new Set(ids))}
          externalEmails={externalEmails}
          onExternalEmailsChange={onExternalEmailsChange}
          className="pt-1"
        />
      </QuickRow>

      <QuickRow icon={MessageSquare}>
        <DescriptionField
          idPrefix={idPrefix}
          variant="bare"
          description={description}
          onDescriptionChange={onDescriptionChange}
          placeholder="Aggiungi una descrizione, link alla call, ordine del giorno…"
        />
      </QuickRow>

      <QuickRow icon={CalendarDays}>
        <SwitchRow
          id={`${idPrefix}-google-sync`}
          label={googleSyncLabel}
          sublabel={googleSyncSublabel}
          checked={googleSync}
          onCheckedChange={onGoogleSyncChange}
          disabled={readOnly}
          title={readOnly ? reason : undefined}
        />
      </QuickRow>
    </div>
  );
}

/** Form di modifica di un evento esistente. Niente tab qui: la scelta
 * evento/proposta esiste solo in creazione. Il submit vive nel footer del
 * dialog (bottone con `form="event-edit-form"`), fuori da questo componente. */
function EditEventFields({
  event,
  clients,
  users,
  userNames,
  action,
  updateState,
}: {
  event: EditableEvent;
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  userNames?: Record<string, string>;
  action: (formData: FormData) => void;
  updateState: EventState;
}) {
  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description ?? "");
  const [clientId, setClientId] = useState(event.clientId ?? "");
  const [when, setWhen] = useState<WhenValue>({
    start: utcToWallInput(event.startAt),
    end: utcToWallInput(event.endAt),
    allDay: event.allDay,
  });
  const [internalIds, setInternalIds] = useState<Set<string>>(
    new Set(event.participantIds),
  );
  const [externalEmails, setExternalEmails] = useState<string[]>(
    event.externalGuestEmails,
  );
  const [googleSync, setGoogleSync] = useState(() => readStoredGoogleSyncDefault());
  const submittedDraft = useRef<CalendarDraft | null>(null);

  function handleAction(formData: FormData) {
    submittedDraft.current = {
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim(),
      startRaw: String(formData.get("startAt") ?? ""),
      endRaw: String(formData.get("endAt") ?? ""),
      allDay: formData.get("allDay") !== null,
      participantIds: formData.getAll("participantIds").map(String),
      externalGuestEmails: formData.getAll("externalGuestEmails").map(String),
    };
    action(formData);
  }

  // Al salvataggio riuscito, se lo switch è attivo esporta su Google Calendar
  // (sostituisce il vecchio bottone "Aggiungi a Google Calendar" separato).
  useEffect(() => {
    if (!updateState.success || !googleSync || !submittedDraft.current) return;
    const detailsUrl = `${window.location.origin}/dashboard/calendario?event=${event.id}`;
    const url = draftToGoogleCalendarUrl(submittedDraft.current, users, detailsUrl);
    window.open(url, "_blank", "noopener,noreferrer");
  }, [updateState.success, googleSync, users, event.id]);

  return (
    <div className="space-y-4">
      <form id="event-edit-form" action={handleAction}>
        <input type="hidden" name="id" value={event.id} />
        <EventQuickFields
          idPrefix="ev-edit"
          clients={clients}
          users={users}
          userNames={userNames}
          title={title}
          onTitleChange={setTitle}
          when={when}
          onWhenChange={setWhen}
          clientId={clientId}
          onClientIdChange={setClientId}
          internalIds={internalIds}
          onInternalIdsChange={setInternalIds}
          externalEmails={externalEmails}
          onExternalEmailsChange={setExternalEmails}
          description={description}
          onDescriptionChange={setDescription}
          googleSync={googleSync}
          onGoogleSyncChange={(next) => {
            setGoogleSync(next);
            storeGoogleSyncDefault(next);
          }}
          googleSyncLabel="Sincronizza con Google Calendar"
          googleSyncSublabel="L'evento è collegato al calendario Google"
        />
      </form>

      {updateState.error ? (
        <p className="text-sm text-destructive">{updateState.error}</p>
      ) : null}
    </div>
  );
}

export function EventDialog({
  clients,
  users,
  userNames,
  open,
  onOpenChange,
  mode,
  fixedClientId,
  fixedProjectId,
}: {
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  userNames?: Record<string, string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: DialogMode;
  /** Cliente preimpostato e non modificabile (scheda cliente): vale solo in
   * creazione — in modifica il cliente è quello salvato sull'evento. */
  fixedClientId?: string;
  /** Progetto preimpostato e non modificabile (azione rapida della pagina
   * progetto): vale solo in creazione, come fixedClientId. */
  fixedProjectId?: string;
}) {
  const isMobile = useIsMobile();

  const [createState, dispatchCreate, createPending] = useFormAction(
    createEventAction,
    {} as EventState,
  );
  const [updateState, updateAction, updatePending] = useFormAction(
    updateEventAction,
    {} as EventState,
  );
  const [proposalState, dispatchProposal, proposalPending] = useFormAction(
    createProposalAction,
    {} as ProposalState,
  );

  const createDraft = useRef<CalendarDraft | null>(null);
  const [proposalLinkOpen, setProposalLinkOpen] = useState(false);

  // Stato di creazione: sollevato qui (non nei sotto-componenti) così i campi
  // in comune (titolo/descrizione/cliente/partecipanti) sopravvivono al cambio
  // tab Evento <-> Proposta di call.
  const [tab, setTab] = useState<"event" | "proposal">("event");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState(fixedClientId ?? "");
  const [internalIds, setInternalIds] = useState<Set<string>>(new Set());
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [when, setWhen] = useState<WhenValue>(() => initialWhen(""));
  const [proposalSlots, setProposalSlots] = useState<SlotDraft[]>(emptySlots());
  const [googleSync, setGoogleSync] = useState(false);

  const event = mode.kind === "edit" ? mode.event : null;
  const initialStart = mode.kind === "create" ? (mode.start ?? "") : "";

  // Reset dei campi di creazione ad ogni nuova apertura del dialog.
  useEffect(() => {
    if (!open || event) return;
    setTab("event");
    setTitle("");
    setDescription("");
    setClientId(fixedClientId ?? "");
    setInternalIds(new Set());
    setExternalEmails([]);
    setWhen(initialWhen(initialStart));
    setProposalSlots(emptySlots(initialStart));
    setGoogleSync(readStoredGoogleSyncDefault());
  }, [open, event, initialStart, fixedClientId]);

  function createAction(formData: FormData) {
    createDraft.current = {
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim(),
      startRaw: String(formData.get("startAt") ?? ""),
      endRaw: String(formData.get("endAt") ?? ""),
      allDay: formData.get("allDay") !== null,
      participantIds: formData.getAll("participantIds").map(String),
      externalGuestEmails: formData.getAll("externalGuestEmails").map(String),
    };
    dispatchCreate(formData);
  }

  useActionToast(createState);
  useActionToast(updateState);
  useActionToast(proposalState);

  // Alla creazione riuscita, se lo switch è attivo esporta subito su Google
  // Calendar (sostituisce il vecchio dialog di conferma incatenato).
  useEffect(() => {
    if (!createState.success) return;
    onOpenChange(false);
    if (googleSync && createDraft.current) {
      const url = draftToGoogleCalendarUrl(createDraft.current, users, null);
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, [createState.success, onOpenChange, googleSync, users]);

  useEffect(() => {
    if (proposalState.success) {
      onOpenChange(false);
      if (proposalState.publicToken) setProposalLinkOpen(true);
    }
  }, [proposalState.success, proposalState.publicToken, onOpenChange]);

  useEffect(() => {
    if (updateState.success) {
      onOpenChange(false);
    }
  }, [updateState.success, onOpenChange]);

  const heading = event
    ? "Modifica evento"
    : tab === "proposal"
      ? "Nuova proposta di call"
      : "Nuovo evento";

  // In creazione l'header mostra solo il segmented Evento/Proposta (il titolo
  // resta per gli screen reader); in modifica il titolo è visibile.
  const withProposal = !event;
  const headerExtra = withProposal ? (
    <TabsList className="w-full">
      <TabsTrigger value="event" className="flex-1">
        Evento
      </TabsTrigger>
      <TabsTrigger value="proposal" className="flex-1">
        Proposta di call
      </TabsTrigger>
    </TabsList>
  ) : undefined;

  const cancelButton = (
    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
      Annulla
    </Button>
  );

  let footer: React.ReactNode;
  if (event) {
    footer = (
      <div className="flex w-full items-center gap-2">
        <ConfirmDeleteButton
          id={event.id}
          action={deleteEventAction}
          title={`Eliminare «${event.title}»?`}
          description="L'evento verrà eliminato dal calendario. Se ha partecipanti o è sincronizzato con Google Calendar, verranno notificati/rimossi di conseguenza."
          success="Evento eliminato"
          onSuccess={() => onOpenChange(false)}
          trigger={
            <Button
              type="button"
              writes
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
              Elimina
            </Button>
          }
        />
        <div className="flex-1" />
        {cancelButton}
        <Button type="submit" form="event-edit-form" disabled={updatePending}>
          {updatePending ? "Salvataggio…" : "Salva modifiche"}
        </Button>
      </div>
    );
  } else if (tab === "proposal") {
    footer = isMobile ? (
      <Button
        type="submit"
        form="proposal-create-form"
        disabled={proposalPending}
        className="h-11 w-full text-base"
      >
        {proposalPending ? "Creazione…" : "Crea proposta"}
      </Button>
    ) : (
      <div className="flex w-full items-center justify-end gap-2">
        {cancelButton}
        <Button type="submit" form="proposal-create-form" disabled={proposalPending}>
          {proposalPending ? "Creazione…" : "Crea proposta"}
        </Button>
      </div>
    );
  } else {
    footer = isMobile ? (
      <Button
        type="submit"
        form="event-create-form"
        disabled={createPending}
        className="h-11 w-full text-base"
      >
        {createPending ? "Creazione…" : "Crea evento"}
      </Button>
    ) : (
      <div className="flex w-full items-center justify-end gap-2">
        {cancelButton}
        <Button type="submit" form="event-create-form" disabled={createPending}>
          {createPending ? "Creazione…" : "Crea evento"}
        </Button>
      </div>
    );
  }

  const body = event ? (
    <EditEventFields
      key={event.id}
      event={event}
      clients={clients}
      users={users}
      userNames={userNames}
      action={updateAction}
      updateState={updateState}
    />
  ) : (
    <>
      <TabsContent value="event" className="mt-0">
        <form id="event-create-form" action={createAction}>
          <EventQuickFields
            idPrefix="ev"
            clients={clients}
            users={users}
            userNames={userNames}
            title={title}
            onTitleChange={setTitle}
            when={when}
            onWhenChange={setWhen}
            clientId={clientId}
            onClientIdChange={setClientId}
            internalIds={internalIds}
            onInternalIdsChange={setInternalIds}
            externalEmails={externalEmails}
            onExternalEmailsChange={setExternalEmails}
            description={description}
            onDescriptionChange={setDescription}
            googleSync={googleSync}
            onGoogleSyncChange={(next) => {
              setGoogleSync(next);
              storeGoogleSyncDefault(next);
            }}
            googleSyncLabel="Aggiungi a Google Calendar"
            googleSyncSublabel="Crea l'evento anche sul calendario Google collegato"
            fixedClientId={fixedClientId}
            fixedProjectId={fixedProjectId}
          />
        </form>

        {createState.error ? (
          <p className="mt-4 text-sm text-destructive">{createState.error}</p>
        ) : null}
      </TabsContent>

      <TabsContent value="proposal" className="mt-0">
        <form id="proposal-create-form" action={dispatchProposal}>
          <ProposalQuickFields
            idPrefix="cp"
            clients={clients}
            users={users}
            title={title}
            onTitleChange={setTitle}
            description={description}
            onDescriptionChange={setDescription}
            clientId={clientId}
            onClientIdChange={setClientId}
            internalIds={internalIds}
            onInternalIdsChange={setInternalIds}
            externalEmails={externalEmails}
            onExternalEmailsChange={setExternalEmails}
            slots={proposalSlots}
            onSlotsChange={setProposalSlots}
            fixedClientId={fixedClientId}
          />
        </form>

        {proposalState.error ? (
          <p className="mt-4 text-sm text-destructive">{proposalState.error}</p>
        ) : null}
      </TabsContent>
    </>
  );

  const modal = (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={heading}
      titleHidden={withProposal}
      headerExtra={headerExtra}
      footer={footer}
    >
      {body}
    </ResponsiveModal>
  );

  return (
    <>
      {event ? (
        modal
      ) : (
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as "event" | "proposal")}
          className="contents"
        >
          {modal}
        </Tabs>
      )}

      <PublicLinkDialog
        open={proposalLinkOpen}
        onOpenChange={setProposalLinkOpen}
        token={proposalState.publicToken ?? null}
      />
    </>
  );
}
