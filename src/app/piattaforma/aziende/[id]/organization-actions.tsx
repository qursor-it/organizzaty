"use client";

import { useActionState, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { TONE_FG_CLASS, TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/app/piattaforma/_components/labels";
import type { DeletionPanelData } from "@/modules/platform/platform.deletion-panel";
import {
  activateOrganizationAction,
  cancelOrganizationDeletionAction,
  startOrganizationDeletionAction,
  changePlanAction,
  extendTrialAction,
  reactivateOrganizationAction,
  setOrganizationLimitsAction,
  setSubscriptionNoteAction,
  setSupportAccessAction,
  suspendOrganizationAction,
  type PlatformActionState,
} from "@/modules/platform/platform.actions";

type Action = (prev: PlatformActionState, formData: FormData) => Promise<PlatformActionState>;

const GIB = 1024 ** 3;

function Panel({
  title,
  organizationId,
  action,
  submitLabel,
  destructive = false,
  withReason = true,
  confirm,
  wide = false,
  disabled = false,
  className,
  children,
}: {
  title: string;
  organizationId: string;
  action: Action;
  submitLabel: string;
  destructive?: boolean;
  withReason?: boolean;
  /** Se presente, il pulsante apre una conferma (solo per le azioni distruttive). */
  confirm?: { title: string; description: string };
  /** A tutta larghezza nella griglia. */
  wide?: boolean;
  /** Spegne il motivo e il pulsante (il resto lo spegne chi passa i figli). */
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  useActionToast(state, undefined, { errors: false });
  const formRef = useRef<HTMLFormElement>(null);
  const confirmed = useRef(false);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <form
        ref={formRef}
        action={formAction}
        onSubmit={(e) => {
          // Prima volta: si ferma e si apre la conferma. Alla conferma il form si reinvia da qui.
          if (confirm && !confirmed.current) {
            e.preventDefault();
            setAsking(true);
            return;
          }
          confirmed.current = false;
        }}
        className={cn(
          "space-y-3 rounded-lg border p-4",
          destructive && TONE_PANEL_CLASS.danger,
          wide && "md:col-span-2",
          className,
        )}
      >
        <h3 className={cn("text-sm font-medium", destructive && TONE_FG_CLASS.danger)}>{title}</h3>
        <input type="hidden" name="organizationId" value={organizationId} />
        {children}
        {withReason && (
          <div className="space-y-1">
            <Label htmlFor={`${title}-reason`}>Motivo (almeno 10 caratteri)</Label>
            <Input id={`${title}-reason`} name="reason" required minLength={10} maxLength={500} disabled={disabled} />
          </div>
        )}
        <Button type="submit" size="sm" variant={destructive ? "destructive" : "outline"} disabled={pending || disabled}>
          {submitLabel}
        </Button>
        {state.error && (
          <p className="text-sm text-destructive" role="alert">
            {state.error}
          </p>
        )}
      </form>
      {confirm && (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={confirm.title}
          description={confirm.description}
          confirmLabel={submitLabel}
          pendingLabel="Un momento..."
          pending={pending}
          onConfirm={() => {
            confirmed.current = true;
            setAsking(false);
            formRef.current?.requestSubmit();
          }}
        />
      )}
    </>
  );
}

function LimitField({
  name,
  label,
  initial,
  unlimited,
  step = 1,
}: {
  name: string;
  label: string;
  initial: number | null;
  unlimited: boolean;
  step?: number;
}) {
  const [noLimit, setNoLimit] = useState(unlimited);
  return (
    <div className="space-y-1">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type="number"
        min={0}
        step={step}
        defaultValue={initial ?? ""}
        placeholder="come la fascia"
        disabled={noLimit}
      />
      <Label className="gap-2 font-normal text-muted-foreground">
        <input
          type="checkbox"
          name={`${name}Unlimited`}
          className="accent-primary"
          checked={noLimit}
          onChange={(e) => setNoLimit(e.target.checked)}
        />
        Nessun limite
      </Label>
    </div>
  );
}

export interface OrganizationActionsProps {
  organizationId: string;
  organizationName: string;
  /** Stato salvato: trial, active, suspended, deleting. */
  status: string;
  planKey: string;
  plans: { key: string; name: string }[];
  note: string | null;
  storageLimitBytesOverride: number | null;
  userLimitOverride: number | null;
  modulesOverride: string[];
  deletion?: DeletionPanelData;
  /** Nessun owner attivo e nessun invito owner in attesa. */
  withoutOwner?: boolean;
}

/** Interruttore dell'accesso del supporto: sta nella card "Accesso del supporto", non nella griglia delle azioni. */
export function SupportAccessSwitch({
  organizationId,
  supportAccessEnabled,
}: {
  organizationId: string;
  supportAccessEnabled: boolean;
}) {
  return (
    <Panel
      title="Interruttore del supporto"
      organizationId={organizationId}
      action={setSupportAccessAction}
      submitLabel={supportAccessEnabled ? "Spegni" : "Accendi"}
      destructive={supportAccessEnabled}
      confirm={
        supportAccessEnabled
          ? {
              title: "Spegnere l'accesso del supporto?",
              description: "Il consenso dell'owner viene revocato e le sessioni aperte cadono.",
            }
          : undefined
      }
    >
      <input type="hidden" name="enabled" value={supportAccessEnabled ? "false" : "true"} />
      <p className="text-xs text-muted-foreground">
        {supportAccessEnabled
          ? "Acceso: l'owner vede la scheda nelle Impostazioni e può dare il consenso. Spegnendo, il consenso vivo viene revocato."
          : "Spento: la scheda non compare nelle Impostazioni dell'azienda, nessun consenso e nessun ingresso."}
      </p>
    </Panel>
  );
}

const PHASE_LABEL: Record<string, string> = { files: "file", rows: "righe", verify: "verifica", final: "chiusura" };
const OFF_NOTE = "Accendi l'esecuzione delle cancellazioni nelle impostazioni prima di avviarne una";

/** Cancellazione dell'azienda (C2): avvio con nome riscritto e attesa, stato e annullo. */
function DeletionPanel({ organizationId, organizationName, status, deletion, withoutOwner }: Pick<OrganizationActionsProps, "organizationId" | "organizationName" | "status" | "deletion" | "withoutOwner">) {
  const [short, setShort] = useState(false);
  if (!deletion) return null;
  const r = deletion.request;
  if (r || status === "deleting") {
    const rowsTotal = r ? Object.values(r.rows).reduce((a, b) => a + b, 0) : 0;
    return (
      <div className="space-y-3 rounded-lg border p-4 md:col-span-2">
        <h3 className="text-sm font-medium">Cancellazione dell&apos;azienda</h3>
        {deletion.paused && <p className="text-sm font-medium">Cancellazione in pausa, data da confermare</p>}
        {withoutOwner && <p className="text-sm text-destructive">Azienda senza owner</p>}
        {r ? (
          <dl className="space-y-1 text-sm">
            <div>Prevista dal: {formatDateTime(r.scheduledFor)}</div>
            <div>Fase: {r.phase ? (PHASE_LABEL[r.phase] ?? r.phase) : "in attesa"}</div>
            <div>Avanzamento: {rowsTotal} righe e {r.files} file tolti</div>
            {r.lastError && <div className="text-destructive">Ultimo errore: {r.lastError}</div>}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Nessuna richiesta registrata.</p>
        )}
        {r?.started ? (
          <p className="text-sm font-medium">In corso: non si può annullare</p>
        ) : (
          <Panel title="Annulla la cancellazione" organizationId={organizationId} action={cancelOrganizationDeletionAction} submitLabel="Annulla la cancellazione" />
        )}
      </div>
    );
  }
  return (
    <Panel
      title="Avvia la cancellazione"
      organizationId={organizationId}
      action={startOrganizationDeletionAction}
      submitLabel="Avvia la cancellazione"
      destructive
      wide
      disabled={!deletion.canStart}
      confirm={{ title: `Cancellare «${organizationName}»?`, description: "Dopo l'attesa i dati vengono tolti per sempre." }}
    >
      {withoutOwner && <p className="text-sm text-destructive">Azienda senza owner</p>}
      {status === "suspended" && (
        <p className="text-xs text-muted-foreground">Azienda sospesa: l&apos;owner non può chiedere la cancellazione, la piattaforma sì.</p>
      )}
      {!deletion.canStart && <p className="text-sm text-muted-foreground">{OFF_NOTE}</p>}
      <fieldset disabled={!deletion.canStart} className="space-y-2">
        <div className="space-y-1">
          <Label htmlFor="del-name">Riscrivi il nome dell&apos;azienda: {organizationName}</Label>
          <Input id="del-name" name="confirmName" required autoComplete="off" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="del-mode">Attesa</Label>
          <NativeSelect id="del-mode" name="graceMode" value={short ? "short" : "standard"} onChange={(e) => setShort(e.target.value === "short")}>
            <option value="standard">Ripensamento standard ({deletion.graceDays} giorni)</option>
            <option value="short">Attesa abbreviata (da 24 ore)</option>
          </NativeSelect>
          {short && (
            <Input name="graceHours" type="number" min={24} max={deletion.graceDays * 24} step={1} defaultValue={24} aria-label="Ore di attesa" />
          )}
          <p className="text-xs text-muted-foreground">
            L&apos;attesa abbreviata riduce il tempo di ripensamento dell&apos;owner: usala solo su richiesta esplicita.
          </p>
        </div>
      </fieldset>
    </Panel>
  );
}

/** Le sole azioni ammesse dallo stato salvato: ogni pannello e' un form con motivo e conferma. */
export function OrganizationActions(p: OrganizationActionsProps) {
  const id = p.organizationId;
  const isTrial = p.status === "trial";
  const isSuspended = p.status === "suspended";
  const modulesMode = p.modulesOverride.includes("*") ? "all" : p.modulesOverride.length > 0 ? "list" : "plan";
  const [mode, setMode] = useState(modulesMode);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Panel title="Cambia fascia" organizationId={id} action={changePlanAction} submitLabel="Cambia fascia" withReason={false}>
        <NativeSelect name="planKey" defaultValue={p.planKey}>
          {p.plans.map((plan) => (
            <option key={plan.key} value={plan.key}>
              {plan.name}
            </option>
          ))}
        </NativeSelect>
      </Panel>

      {isTrial && (
        <Panel title="Proroga la prova" organizationId={id} action={extendTrialAction} submitLabel="Proroga">
          <div className="space-y-1">
            <Label htmlFor="extend-days">Giorni (da 1 a 60)</Label>
            <Input id="extend-days" name="days" type="number" min={1} max={60} step={1} defaultValue={7} required />
          </div>
        </Panel>
      )}

      {isTrial && (
        <Panel title="Attiva l'abbonamento" organizationId={id} action={activateOrganizationAction} submitLabel="Attiva">
          <div className="space-y-1">
            <Label htmlFor="activate-end">Fine del periodo (vuota = senza scadenza)</Label>
            <Input id="activate-end" name="periodEndsAt" type="date" />
          </div>
        </Panel>
      )}

      <Panel title="Nota interna" organizationId={id} action={setSubscriptionNoteAction} submitLabel="Salva la nota" withReason={false}>
        <Textarea name="note" defaultValue={p.note ?? ""} maxLength={2000} rows={3} />
      </Panel>

      <Panel title="Limiti e moduli" organizationId={id} action={setOrganizationLimitsAction} submitLabel="Salva i limiti" wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <LimitField
            name="storageGb"
            label="Spazio (GB)"
            initial={p.storageLimitBytesOverride !== null && p.storageLimitBytesOverride >= 0 ? Math.round(p.storageLimitBytesOverride / GIB) : null}
            unlimited={p.storageLimitBytesOverride === -1}
          />
          <LimitField
            name="users"
            label="Utenti"
            initial={p.userLimitOverride !== null && p.userLimitOverride >= 0 ? p.userLimitOverride : null}
            unlimited={p.userLimitOverride === -1}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Un limite utenti sotto gli utenti attivi &egrave; ammesso: non toglie nessuno, ma blocca i nuovi inviti.
        </p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Moduli</legend>
          {[
            ["plan", "Come la fascia"],
            ["all", "Tutti"],
            ["list", "Solo questi"],
          ].map(([value, label]) => (
            <Label key={value} className="mr-4 inline-flex gap-2 font-normal">
              <input
                type="radio"
                name="modulesMode"
                value={value}
                className="accent-primary"
                checked={mode === value}
                onChange={() => setMode(value!)}
              />
              {label}
            </Label>
          ))}
          {mode === "list" && (
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {MODULE_KEYS.map((key) => (
                <Label key={key} className="gap-2 font-normal">
                  <input
                    type="checkbox"
                    name="modules"
                    value={key}
                    className="accent-primary"
                    defaultChecked={p.modulesOverride.includes(key)}
                  />
                  {key}
                </Label>
              ))}
            </div>
          )}
        </fieldset>
      </Panel>

      <DeletionPanel organizationId={id} organizationName={p.organizationName} status={p.status} deletion={p.deletion} withoutOwner={p.withoutOwner} />

      {isSuspended ? (
        <Panel
          title="Riattiva l'azienda"
          organizationId={id}
          action={reactivateOrganizationAction}
          submitLabel="Riattiva"
          wide
        />
      ) : (
        p.status !== "deleting" && (
          <Panel
            title="Sospendi l'azienda"
            organizationId={id}
            action={suspendOrganizationAction}
            submitLabel="Sospendi"
            destructive
            wide
            confirm={{
              title: `Sospendere «${p.organizationName}»?`,
              description: "I suoi utenti non potranno più entrare.",
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="suspend-name">Riscrivi il nome dell&apos;azienda: {p.organizationName}</Label>
              <Input id="suspend-name" name="confirmName" required autoComplete="off" />
            </div>
          </Panel>
        )
      )}
    </div>
  );
}
