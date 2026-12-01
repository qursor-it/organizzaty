"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { copyToClipboard } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import { useActionToast } from "../_components/use-action-toast";
import {
  generateLeadFormTokenAction,
  generateMcpTokenAction,
  revokeLeadFormTokenAction,
  revokeMcpTokenAction,
  updateSettingsAction,
  type SettingsState,
} from "./actions";
import { TONE_PANEL_CLASS, TONE_TEXT_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import {
  QUOTE_DOC_FONT_KEYS,
  QUOTE_DOC_FONTS,
  resolveQuoteDocFont,
} from "@/lib/quote-doc/fonts";

/** Token del connettore, nella forma minima che serve alla tabella. */
export interface McpTokenRow {
  id: string;
  name: string;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}

const initialState: SettingsState = {};

function Field({
  name,
  label,
  defaultValue,
  type = "text",
  step,
  disabled,
  hint,
}: {
  name: string;
  label: string;
  defaultValue?: string | number | null;
  type?: string;
  step?: string;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        step={step}
        defaultValue={defaultValue ?? ""}
        disabled={disabled}
      />
      {hint ? <Hint>{hint}</Hint> : null}
    </div>
  );
}

function CheckboxField({
  name,
  label,
  defaultChecked,
  disabled,
}: {
  name: string;
  label: string;
  defaultChecked: boolean;
  disabled?: boolean;
}) {
  return (
    <label
      htmlFor={name}
      className="flex min-h-10 items-center gap-3 rounded-md border px-3 py-2 text-sm"
    >
      {/* Dice all'azione "questo form contiene la checkbox": senza, tolta e
          assente sarebbero la stessa cosa (vedi CHECKBOXES in actions.ts). */}
      <input type="hidden" name={name} value="false" disabled={disabled} />
      <input
        id={name}
        name={name}
        type="checkbox"
        defaultChecked={defaultChecked}
        disabled={disabled}
        className="size-4"
      />
      <span className="font-medium">{label}</span>
    </label>
  );
}

/** Spiegazione sotto un campo o un gruppo di campi. */
function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** Durate offerte dai bottoni del connettore ("never" = valido fino alla revoca). */
const SCADENZE_CONNETTORE = [
  ["7", "7 giorni"],
  ["30", "30 giorni"],
  ["90", "90 giorni"],
  ["180", "6 mesi"],
  ["365", "1 anno"],
  ["never", "Mai"],
] as const;

/** Select della scadenza del token del connettore (impostazioni e profilo). */
export function ScadenzaConnettore({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-xs">
        Scadenza
      </Label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="h-8 w-auto"
      >
        {SCADENZE_CONNETTORE.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** Riquadro di sola lettura con il testo da copiare (endpoint, comando CLI). */
export function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs whitespace-pre">
          {value}
        </code>
        <Button
          type="button"
          variant="outline"
          size="icon"
          title={copied ? "Copiato!" : `Copia ${label.toLowerCase()}`}
          onClick={() => {
            void copyToClipboard(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? (
            <Check className={TONE_TEXT_CLASS.success} aria-hidden />
          ) : (
            <Copy aria-hidden />
          )}
          <span className="sr-only">Copia</span>
        </Button>
      </div>
    </div>
  );
}

function giorno(d: Date | null): string {
  return d ? new Date(d).toLocaleDateString("it-IT") : "—";
}

/**
 * Token del connettore per claude.ai intestati al service account. Le azioni
 * si chiamano direttamente, senza un <form>: la sezione non salva campi.
 *
 * L'URL compare UNA volta sola, subito dopo l'emissione: contiene il token in
 * chiaro, che dopo questa risposta non esiste piu' da nessuna parte.
 */
const MCP_TOKEN_COPY = {
  label: "Token per claude.ai",
  generateLabel: "Genera URL per claude.ai",
  secretLabel: "URL del connettore",
  secretWarning: "Copialo ora: l'URL contiene il token e non verrà mostrato di nuovo.",
};

async function generateMcpUrl(scadenza: string) {
  const res = await generateMcpTokenAction(scadenza);
  return { value: res.url, error: res.error };
}

export function McpTokens({
  tokens,
  canIssue,
  serviceAccountEmail,
  serviceAccountExists,
  copy = MCP_TOKEN_COPY,
  generate = generateMcpUrl,
  revoke = revokeMcpTokenAction,
  scadenzaId = "mcp-scadenza",
}: {
  tokens: McpTokenRow[];
  canIssue: boolean;
  /** L'email del service account dell'azienda: quella esistente, o quella che avrà. */
  serviceAccountEmail: string;
  serviceAccountExists: boolean;
  /** Testi e azioni: di default quelli del connettore, li cambia la sezione dei form lead. */
  copy?: typeof MCP_TOKEN_COPY;
  generate?: (scadenza: string) => Promise<{ value?: string; error?: string }>;
  revoke?: (id: string) => Promise<{ error?: string }>;
  scadenzaId?: string;
}) {
  const [pending, start] = useTransition();
  const [secret, setSecret] = useState<string | null>(null);
  const [scadenza, setScadenza] = useState("90");
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      <Label>{copy.label}</Label>
      {tokens.length > 0 ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Nome</th>
                <th className="px-3 py-2 font-medium">Creato</th>
                <th className="px-3 py-2 font-medium">Ultimo uso</th>
                <th className="px-3 py-2 font-medium">Scade</th>
                <th className="px-3 py-2 font-medium">Stato</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => {
                const revocato = t.revokedAt !== null;
                const scaduto = t.expiresAt !== null && new Date(t.expiresAt) < new Date();
                return (
                  <tr key={t.id} className="border-t">
                    <td className="px-3 py-2 font-mono">{t.name}</td>
                    <td className="px-3 py-2 tabular-nums">{giorno(t.createdAt)}</td>
                    <td className="px-3 py-2 tabular-nums">{giorno(t.lastUsedAt)}</td>
                    <td className="px-3 py-2 tabular-nums">{giorno(t.expiresAt)}</td>
                    <td className="px-3 py-2">
                      {revocato ? "Revocato" : scaduto ? "Scaduto" : "Attivo"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {revocato ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          // La revoca è di chi amministra le impostazioni
                          // (stesso gate che rende visibile la sezione);
                          // emettere è dell'owner soltanto.
                          disabled={pending}
                          onClick={() =>
                            start(async () => {
                              const res = await revoke(t.id);
                              setError(res.error ?? null);
                            })
                          }
                        >
                          Revoca
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Nessun token emesso.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending || !canIssue}
          onClick={() =>
            start(async () => {
              const res = await generate(scadenza);
              setSecret(res.value ?? null);
              setError(res.error ?? null);
            })
          }
        >
          {pending ? "Genero..." : copy.generateLabel}
        </Button>
        <ScadenzaConnettore
          id={scadenzaId}
          value={scadenza}
          onChange={setScadenza}
          disabled={pending || !canIssue}
        />
        <span className="text-xs text-muted-foreground">
          Intestato a <code>{serviceAccountEmail}</code>.
          {canIssue ? null : " Solo l'owner può emetterlo."}
        </span>
      </div>
      {serviceAccountExists ? null : (
        <p className="text-xs text-muted-foreground">
          Il service account del connettore non esiste ancora: verrà creato al primo token.
        </p>
      )}

      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {secret ? (
        <div className={cn("space-y-2 rounded-md border p-3", TONE_PANEL_CLASS.warning)}>
          <p className="text-xs font-medium">{copy.secretWarning}</p>
          <CopyBox label={copy.secretLabel} value={secret} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Una card con il suo form e il suo «Salva». Ogni sezione della pagina salva
 * solo i propri campi: l'azione scrive ciò che riceve e lascia stare il resto.
 */
function SettingsCard({
  title,
  description,
  canEdit,
  children,
}: {
  title: string;
  description?: ReactNode;
  canEdit: boolean;
  children: ReactNode;
}) {
  const [state, action, pending] = useFormAction(updateSettingsAction, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <form action={action} className="flex flex-col gap-6">
        <CardContent className="space-y-6">{children}</CardContent>
        <CardFooter className="flex flex-wrap items-center gap-3 border-t">
          {canEdit ? (
            <>
              <Button type="submit" disabled={pending}>
                {pending ? "Salvataggio…" : "Salva"}
              </Button>
              {state.error ? (
                <span className="text-sm text-destructive" role="alert">
                  {state.error}
                </span>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Solo owner e admin possono modificare queste impostazioni.
            </p>
          )}
        </CardFooter>
      </form>
    </Card>
  );
}

type SectionProps = { settings: AppSettingsData; canEdit: boolean };

export function BrandSettingsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard
      title="Nome e sito"
      description="Compaiono nel titolo della pagina, in cima alla barra laterale e nei PDF dei preventivi."
      canEdit={canEdit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="brandName" label="Nome del brand" defaultValue={settings.brandName} disabled={!canEdit} />
        <Field
          name="brandWebsite"
          label="Sito"
          type="url"
          defaultValue={settings.brandWebsite}
          disabled={!canEdit}
          hint="Se c'è, il nome in alto a sinistra diventa un link al sito."
        />
      </div>
    </SettingsCard>
  );
}

export function AppDefaultsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard
      title="Valori predefiniti"
      description="Valgono per tutto il team; ognuno può scegliere il proprio tema dal profilo."
      canEdit={canEdit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="defaultTheme">Tema</Label>
          <Select name="defaultTheme" defaultValue={settings.defaultTheme} disabled={!canEdit}>
            <SelectTrigger id="defaultTheme" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="light">Chiaro</SelectItem>
              <SelectItem value="dark">Scuro</SelectItem>
              <SelectItem value="system">Sistema</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Field
          name="defaultCurrency"
          label="Valuta"
          defaultValue={settings.defaultCurrency}
          disabled={!canEdit}
          hint="Proposta su nuovi preventivi e fatture."
        />
      </div>
      <CheckboxField
        name="revenueGoalEnabled"
        label="Mostra l'obiettivo di fatturato in dashboard"
        defaultChecked={settings.revenueGoalEnabled}
        disabled={!canEdit}
      />
    </SettingsCard>
  );
}

export function QuoteSettingsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard
      title="Preventivi"
      description="Numerazione e valori proposti su ogni nuovo preventivo."
      canEdit={canEdit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="quoteNumberPrefix"
          label="Prefisso del numero"
          defaultValue={settings.quoteNumberPrefix}
          disabled={!canEdit}
        />
        <Field
          name="quoteNumberNextSequence"
          label="Prossimo numero"
          type="number"
          defaultValue={settings.quoteNumberNextSequence}
          disabled={!canEdit}
        />
      </div>
      <CheckboxField
        name="quoteNumberIncludeYear"
        label="Includi l'anno nel numero"
        defaultChecked={settings.quoteNumberIncludeYear}
        disabled={!canEdit}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          name="quoteDefaultTaxRate"
          label="IVA predefinita %"
          type="number"
          step="0.01"
          defaultValue={settings.quoteDefaultTaxRate}
          disabled={!canEdit}
        />
        <Field
          name="quoteDefaultValidityDays"
          label="Validità (giorni)"
          type="number"
          defaultValue={settings.quoteDefaultValidityDays}
          disabled={!canEdit}
        />
        <div className="space-y-2">
          <Label htmlFor="quoteFontFamily">Font del PDF</Label>
          <Select
            name="quoteFontFamily"
            defaultValue={resolveQuoteDocFont(settings.quoteFontFamily)}
            disabled={!canEdit}
          >
            <SelectTrigger id="quoteFontFamily" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {QUOTE_DOC_FONT_KEYS.map((key) => (
                <SelectItem key={key} value={key}>
                  {QUOTE_DOC_FONTS[key].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </SettingsCard>
  );
}

export function InvoiceDefaultsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard title="Fatture" description="Valori proposti su ogni nuova fattura." canEdit={canEdit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="invoiceDefaultPaymentDueDays"
          label="Scadenza del pagamento (giorni)"
          type="number"
          defaultValue={settings.invoiceDefaultPaymentDueDays}
          disabled={!canEdit}
        />
        <Field
          name="marcaDaBolloAmount"
          label="Marca da bollo (EUR)"
          type="number"
          step="0.01"
          defaultValue={settings.marcaDaBolloAmount}
          disabled={!canEdit}
        />
      </div>
    </SettingsCard>
  );
}

export function TaskSettingsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard
      title="Automatismi dei task"
      description="Imposta 0 per spegnere uno dei due."
      canEdit={canEdit}
    >
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          name="taskAutoArchiveDays"
          label="Archivia i completati dopo (giorni)"
          type="number"
          defaultValue={settings.taskAutoArchiveDays}
          disabled={!canEdit}
          hint="I task completati passano nell'archivio della kanban dopo questi giorni dal completamento."
        />
        <Field
          name="taskStaleReminderDays"
          label="Promemoria per i task fermi dopo (giorni)"
          type="number"
          defaultValue={settings.taskStaleReminderDays}
          disabled={!canEdit}
          hint="Se un task non cambia colonna o stato per questi giorni, l'assegnatario riceve un promemoria; i successivi si diradano (1, 1, 2, 3, 5… volte questi giorni)."
        />
      </div>
    </SettingsCard>
  );
}

export function DiscordSettingsForm({ settings, canEdit }: SectionProps) {
  return (
    <SettingsCard
      title="Discord"
      description="Messaggi sul canale del team. Per essere menzionato, ognuno inserisce il proprio ID Discord nel profilo."
      canEdit={canEdit}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Field
          name="discordWebhookUrl"
          label="Webhook URL"
          defaultValue={settings.discordWebhookUrl}
          disabled={!canEdit}
        />
        <CheckboxField
          name="discordEnabled"
          label="Notifiche attive"
          defaultChecked={settings.discordEnabled}
          disabled={!canEdit}
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Quando avvisare</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <CheckboxField
            name="discordNotifyTaskAssigned"
            label="Task assegnato"
            defaultChecked={settings.discordNotifyTaskAssigned}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyTaskStale"
            label="Task fermo da troppo tempo"
            defaultChecked={settings.discordNotifyTaskStale}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyLeadReceived"
            label="Nuovo lead dal form di un sito"
            defaultChecked={settings.discordNotifyLeadReceived}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyCalendarEvent"
            label="Evento in calendario"
            defaultChecked={settings.discordNotifyCalendarEvent}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyCallProposalCreated"
            label="Nuova proposta di call"
            defaultChecked={settings.discordNotifyCallProposalCreated}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyCallProposalSelected"
            label="Risposta a una proposta di call"
            defaultChecked={settings.discordNotifyCallProposalSelected}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyCallProposalConfirmed"
            label="Call confermata"
            defaultChecked={settings.discordNotifyCallProposalConfirmed}
            disabled={!canEdit}
          />
          <CheckboxField
            name="discordNotifyCallProposalDeclined"
            label="Proposta di call rifiutata"
            defaultChecked={settings.discordNotifyCallProposalDeclined}
            disabled={!canEdit}
          />
        </div>
      </fieldset>
    </SettingsCard>
  );
}

const LEAD_FORM_TOKEN_COPY = {
  label: "Chiavi dei form",
  generateLabel: "Genera chiave per un sito",
  secretLabel: "Chiave del form",
  secretWarning: "Copiala ora nelle variabili d'ambiente del server del sito: non verrà mostrata di nuovo.",
};

async function generateLeadFormKey(scadenza: string) {
  const res = await generateLeadFormTokenAction(scadenza);
  return { value: res.token, error: res.error };
}

/**
 * Form contatti dei siti → lead (POST /api/v1/leads/intake). Le chiavi sono
 * del service account come quelle del connettore, ma valgono solo lì.
 */
export function LeadFormSettings({
  endpointUrl,
  tokens,
  canIssue,
  serviceAccountEmail,
  serviceAccountExists,
}: {
  endpointUrl: string;
  tokens: McpTokenRow[];
  canIssue: boolean;
  serviceAccountEmail: string;
  serviceAccountExists: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Form contatti dei siti</CardTitle>
        <CardDescription>
          Ogni invio del form di un sito crea un lead. La chiave va solo sul server del sito, mai nel codice della
          pagina: le chiamate dal browser vengono rifiutate.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <CopyBox label="Endpoint (POST)" value={endpointUrl} />
        <CopyBox
          label="Esempio"
          value={`curl -X POST ${endpointUrl} -H "Authorization: Bearer hub_form_..." -H "Content-Type: application/json" -d '{"name":"Mario Rossi","email":"mario@example.com","message":"...","source":"qursor.it"}'`}
        />
        <McpTokens
          tokens={tokens}
          canIssue={canIssue}
          serviceAccountEmail={serviceAccountEmail}
          serviceAccountExists={serviceAccountExists}
          copy={LEAD_FORM_TOKEN_COPY}
          generate={generateLeadFormKey}
          revoke={revokeLeadFormTokenAction}
          scadenzaId="lead-form-scadenza"
        />
      </CardContent>
    </Card>
  );
}

export interface McpProps {
  /** Stato EFFETTIVO: colonna se decisa, altrimenti il fallback FEATURE_MCP. */
  effectiveEnabled: boolean;
  endpointUrl: string;
  /** La superficie reale esposta al connettore (MCP_TOOL_NAMES). */
  toolNames: readonly string[];
  /** Email del service account dell'azienda: quella esistente, o quella che avrà. */
  serviceAccountEmail: string;
  serviceAccountExists: boolean;
  /** Token `mcp` già emessi (vuoto se non si amministrano le impostazioni). */
  tokens: McpTokenRow[];
  /** Emettere un token per un altro utente è dell'owner soltanto. */
  canIssueTokens: boolean;
}

export function ConnectorSettings({ canEdit, mcp }: { canEdit: boolean; mcp: McpProps }) {
  return (
    <>
      <SettingsCard
        title="Connettore Claude (MCP)"
        description="Claude (claude.ai, Claude Desktop, Claude Code) legge e scrive sulla board. Nessun tool di eliminazione è esposto. Chi può usarlo si decide per persona dal modulo «MCP» nella pagina Utenti."
        canEdit={canEdit}
      >
        <CheckboxField
          name="mcpEnabled"
          label="Connettore attivo"
          // Lo stato EFFETTIVO, perché finché il toggle non
          // è mai stato salvato (colonna null) decide FEATURE_MCP.
          defaultChecked={mcp.effectiveEnabled}
          disabled={!canEdit}
        />
        <Hint>
          Ognuno lo collega col proprio account (i suoi permessi, il suo nome nel registro) da Profilo → Token e
          connettore, con un token «solo per il connettore»: riceve anche l&apos;URL da incollare su claude.ai.
        </Hint>
      </SettingsCard>

      <Card>
        <CardHeader>
          <CardTitle>Collegamento</CardTitle>
          <CardDescription>Indirizzo e comando da usare nei client.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CopyBox label="Endpoint" value={mcp.endpointUrl} />
          <CopyBox
            label="Comando per Claude Code"
            value={`claude mcp add --transport http hub ${mcp.endpointUrl} --header "Authorization: Bearer hub_mcp_..."`}
          />
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Tool esposti ({mcp.toolNames.length})
            </summary>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {mcp.toolNames.map((name) => (
                <code key={name} className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-xs">
                  {name}
                </code>
              ))}
            </div>
          </details>
        </CardContent>
      </Card>

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>Account condiviso del connettore</CardTitle>
            <CardDescription>
              Per un connettore aggiunto una volta per tutta l&apos;organizzazione Claude: le scritture risultano a
              «Claude (connettore)», non a una persona.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <McpTokens
              tokens={mcp.tokens}
              canIssue={mcp.canIssueTokens}
              serviceAccountEmail={mcp.serviceAccountEmail}
              serviceAccountExists={mcp.serviceAccountExists}
            />
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
