import { hasFeature } from "@/lib/edition";
import { findDisabledModules } from "@/lib/auth/member";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { withOrganization } from "@/lib/organization-context";
import { pruneRateLimit } from "@/lib/rate-limit";
import { sweepActivityReminders } from "@/modules/activities/activity.service";
import { syncAllAccounts } from "@/modules/email-accounts/email-account.service";
import { cleanupExports } from "@/modules/exports/export.job";
import { expireImports } from "@/modules/imports/import.job";
import { deleteExpiredPendingRegistrations } from "@/modules/registration/registration.repository";
import { deletionNoticesReady } from "@/modules/org-deletion/org-deletion.notices";
import { runOrganizationDeletion } from "@/modules/org-deletion/org-deletion.engine";
import { inTransaction, writeRequest } from "@/modules/org-deletion/org-deletion.repository";
import {
  observeAccountsWithoutOrganization,
  runLegalProofPrune,
  runPendingStorageOps,
  runPendingUserErasures,
} from "./subscription.cron.cleanup";
import { announceSubscriptionWarning } from "./subscription.notify";
import {
  claimDeletionNotice,
  findSubscriptionWithPlan,
  confirmDeletionNotice,
  claimWarningThreshold,
  findPlatformSettings,
  listDueDeletions,
  listScheduledDeletions,
  listSubscriptionsWithPlan,
  releaseDeletionNotice,
  releaseWarningThreshold,
  type DeletionNoticeState,
  type SubscriptionWithPlan,
} from "./subscription.repository";
import { computeAccessState, type AccessState } from "./subscription.state";

/**
 * Il giro periodico del servizio `cron` dei compose (ogni 15 minuti), chiamato dalla rotta
 * interna `POST /api/internal/cron/tick`. Non ha un utente e non ha un'azienda: i passi
 * globali girano senza contesto, quelli per azienda dentro `withOrganization`.
 * Ogni passo e' isolato: un errore finisce nella risposta e non ferma gli altri.
 * Girano ovunque i passi che servono a ogni installazione (export, importazioni, sync email, pulizie). Gli avvisi di
 * prova, il blocco e la cancellazione delle aziende sono dell'hosting di Qursor: senza `planLimits` si saltano.
 */
export type CronStep = { name: string; ok: boolean; detail: string };
export type CronTickResult = { steps: CronStep[] };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** L'avviso finale di un'azienda gia' oltre i 60 giorni vale da 20 ore a 7 giorni dopo essere stato accodato. */
export const FINAL_NOTICE_MIN_MS = 20 * HOUR_MS;
export const FINAL_NOTICE_MAX_MS = 7 * DAY_MS;
const WARNING_THRESHOLDS = [1, 3, 7] as const;
/** Il giro del cron ha 300 s di wget: il passo che cancella si ferma ai 240 s dall'inizio. */
const DELETION_BUDGET_MS = 240_000;
/** Giorni dopo la scadenza del link oltre i quali una registrazione non confermata si cancella. */
const PENDING_REGISTRATION_GRACE_DAYS = 7;

type Company = { sub: SubscriptionWithPlan; state: AccessState; lockedSince: Date | null };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "errore sconosciuto");

/** Soglia di avviso raggiunta dai giorni che mancano: la piu' stretta tra 7, 3 e 1; `null` se ne mancano piu' di 7. */
export function warningThreshold(msLeft: number): 1 | 3 | 7 | null {
  if (msLeft <= 0) return null;
  const daysLeft = Math.ceil(msLeft / DAY_MS);
  return WARNING_THRESHOLDS.find((t) => daysLeft <= t) ?? null;
}

/**
 * L'avviso finale di una cancellazione per blocco e' valido? Soglia 1 accodata tra 20 ore e 7 giorni fa e dopo
 * l'accensione di `autoDeleteLocked`: solo allora la cancellazione e' ammessa (la usa il passo che cancella).
 */
/** La piu' recente tra le due accensioni: un avviso finale di blocco deve essere successivo a entrambe. */
export function lockedNoticeSince(settings: { autoDeleteLockedSince: Date | null; deletionRunEnabledSince: Date | null }): Date | null {
  const { autoDeleteLockedSince: a, deletionRunEnabledSince: b } = settings;
  if (!a || !b) return null;
  return a.getTime() >= b.getTime() ? a : b;
}

export function finalNoticeValid(notice: DeletionNoticeState, autoDeleteLockedSince: Date | null, now: Date): boolean {
  if (notice.days !== 1 || !notice.warnedAt) return false;
  // Senza l'ora dell'accensione non si puo' dire che l'avviso e' successivo: fallisce chiuso.
  if (!autoDeleteLockedSince || notice.warnedAt.getTime() <= autoDeleteLockedSince.getTime()) return false;
  const age = now.getTime() - notice.warnedAt.getTime();
  return age >= FINAL_NOTICE_MIN_MS && age <= FINAL_NOTICE_MAX_MS;
}

type DeletionGateSettings = {
  autoDeleteLocked: boolean;
  lockedDeleteDays: number;
  autoDeleteLockedSince: Date | null;
  deletionRunEnabledSince: Date | null;
};

/**
 * Un blocco da convertire in cancellazione adesso: ancora bloccato, oltre i giorni, con l'avviso finale valido dopo le accensioni.
 * La usano il passo "cancellazioni" e l'anteprima del pannello, cosi' l'elenco coincide con la scelta del cron.
 */
export function lockedConversionDue(sub: SubscriptionWithPlan, settings: DeletionGateSettings, now: Date): boolean {
  const since = lockedNoticeSince(settings);
  if (!settings.autoDeleteLocked || !since || sub.organizationId === DEFAULT_ORGANIZATION_ID) return false;
  const access = computeAccessState(sub, now);
  if (access.state !== "locked" || !access.lockedSince) return false;
  if (now.getTime() - access.lockedSince.getTime() < settings.lockedDeleteDays * DAY_MS) return false;
  const notice: DeletionNoticeState = { days: sub.lastDeletionWarningDays, warnedAt: sub.deletionWarnedAt };
  return finalNoticeValid(notice, since, now) && sub.deletionWarnedAt !== null;
}

/** Una richiesta con la data passata e non ancora partita puo' iniziare? `since_missing` e `waiting` la fermano (fallisce chiuso). */
export function requestStartGate(
  sub: SubscriptionWithPlan | null,
  settings: { deletionRunEnabledSince: Date | null },
  now: Date,
): "start" | "since_missing" | "waiting" {
  if (settings.deletionRunEnabledSince === null) return "since_missing";
  const notice: DeletionNoticeState = { days: sub?.lastDeletionWarningDays ?? null, warnedAt: sub?.deletionWarnedAt ?? null };
  return finalNoticeValid(notice, settings.deletionRunEnabledSince, now) ? "start" : "waiting";
}

/**
 * Che soglia di avviso di cancellazione manca? `msLeft` e' il tempo alla cancellazione. Con tempo finito (azienda bloccata gia'
 * oltre i giorni) serve l'avviso finale, a meno che ce ne sia uno recente e dopo l'accensione (valido o in attesa delle 20 ore).
 */
export function deletionNoticeThreshold(msLeft: number, notice: DeletionNoticeState, opts: { overdueAllowed: boolean; since: Date | null; now: Date }): 1 | 3 | 7 | null {
  if (msLeft > 0) {
    const t = warningThreshold(msLeft);
    return t === null || (notice.days !== null && notice.days <= t) ? null : t;
  }
  if (!opts.overdueAllowed) return null;
  const fresh =
    notice.days === 1 &&
    notice.warnedAt !== null &&
    (!opts.since || notice.warnedAt.getTime() > opts.since.getTime()) &&
    opts.now.getTime() - notice.warnedAt.getTime() <= FINAL_NOTICE_MAX_MS;
  return fresh ? null : 1;
}

async function step(steps: CronStep[], name: string, fn: () => Promise<{ ok?: boolean; detail: string }>): Promise<void> {
  try {
    const r = await fn();
    steps.push({ name, ok: r.ok ?? true, detail: r.detail });
  } catch (e) {
    steps.push({ name, ok: false, detail: messageOf(e) });
  }
}

/** Passo dell'hosting di Qursor (prova, blocco, cancellazione delle aziende): senza `planLimits` non gira e risulta saltato. */
async function hostedStep(steps: CronStep[], name: string, fn: () => Promise<{ ok?: boolean; detail: string }>): Promise<void> {
  if (!hasFeature("planLimits")) {
    steps.push({ name, ok: true, detail: "saltato: solo nel servizio ospitato" });
    return;
  }
  await step(steps, name, fn);
}

export async function runCronTick(now: Date = new Date()): Promise<CronTickResult> {
  const steps: CronStep[] = [];
  const tickStart = Date.now();
  let companies: Company[] = [];
  let companiesLoaded = false;

  await step(steps, "aziende", async () => {
    const subs = await listSubscriptionsWithPlan();
    companies = subs.map((sub) => ({ sub, ...computeAccessState(sub, now) }));
    companiesLoaded = true;
    const byState = new Map<AccessState, number>();
    for (const c of companies) byState.set(c.state, (byState.get(c.state) ?? 0) + 1);
    return { detail: `${companies.length} aziende (${[...byState].map(([s, n]) => `${s}: ${n}`).join(", ") || "nessuna"})` };
  });

  await step(steps, "export-scaduti", async () => {
    const r = await cleanupExports({ now });
    return { detail: `${r.expiredJobs} scaduti, ${r.failedJobs} interrotti, ${r.droppedDatabases} database tolti` };
  });

  await step(steps, "importazioni", async () => {
    const r = await expireImports(now);
    return { detail: `${r.abortedUploads} caricamenti abortiti, ${r.expiredArchives} archivi scaduti` };
  });

  await step(steps, "sync-email", async () => {
    // Interruttore per i test (e2e): spento per default, mai da accendere in produzione. Non tocca nessuna casella.
    if (process.env.EMAIL_SYNC_DISABLED === "true") return { detail: "sincronizzazione email spenta" };
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    const targets = companies.filter((c) => c.state === "active" || c.state === "trial");
    const failed: string[] = [];
    let accounts = 0;
    let newEmails = 0;
    for (const c of targets) {
      try {
        // Email spente dall'azienda (impostazioni, scheda Moduli): le caselle non si toccano.
        if ((await findDisabledModules(c.sub.organizationId)).includes("email_accounts")) continue;
        const results = await withOrganization(c.sub.organizationId, () => syncAllAccounts());
        accounts += results.length;
        newEmails += results.reduce((n, r) => n + r.newEmails, 0);
      } catch (e) {
        failed.push(`${c.sub.organizationId}: ${messageOf(e)}`);
      }
    }
    const head = `${targets.length - failed.length}/${targets.length} aziende, ${accounts} caselle, ${newEmails} email nuove`;
    return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
  });

  await step(steps, "promemoria-attivita", async () => {
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    const targets = companies.filter((c) => c.state === "active" || c.state === "trial");
    const failed: string[] = [];
    let sent = 0;
    for (const c of targets) {
      try {
        sent += await withOrganization(c.sub.organizationId, () => sweepActivityReminders(now));
      } catch (e) {
        failed.push(`${c.sub.organizationId}: ${messageOf(e)}`);
      }
    }
    const head = `${targets.length - failed.length}/${targets.length} aziende, ${sent} promemoria`;
    return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
  });

  await hostedStep(steps, "avvisi-prova", async () => {
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    let sent = 0;
    const failed: string[] = [];
    for (const c of companies) {
      if (c.state !== "trial" || !c.sub.trialEndsAt) continue;
      const daysLeft = warningThreshold(c.sub.trialEndsAt.getTime() - now.getTime());
      if (daysLeft === null) continue;
      const previous = c.sub.lastWarningDays;
      if (previous !== null && previous <= daysLeft) continue;
      try {
        if (!(await claimWarningThreshold(c.sub.organizationId, daysLeft))) continue;
        try {
          await announceSubscriptionWarning({ organizationId: c.sub.organizationId, daysLeft, kind: "trial" });
          sent += 1;
        } catch (e) {
          // L'avviso non e' partito: la soglia torna libera e il prossimo tick riprova.
          await releaseWarningThreshold(c.sub.organizationId, daysLeft, previous);
          throw e;
        }
      } catch (e) {
        failed.push(`${c.sub.organizationId}: ${messageOf(e)}`);
      }
    }
    const head = `${sent} avvisi inviati`;
    return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
  });

  await hostedStep(steps, "aziende-bloccate", async () => {
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    const locked = companies.filter((c) => c.state === "locked");
    const settings = await findPlatformSettings();
    if (!settings) throw new Error("Riga PlatformSettings mancante: impossibile leggere i giorni di blocco");
    const deleteDays = settings.lockedDeleteDays;
    const overdue = locked.filter((c) => c.lockedSince && now.getTime() - c.lockedSince.getTime() >= deleteDays * DAY_MS);
    // Solo osservare: la cancellazione dei dati e' una fase a parte (C2) e qui non cancella niente.
    if (overdue.length) {
      console.warn(`[cron] aziende bloccate da oltre ${deleteDays} giorni: ${overdue.map((c) => c.sub.organizationId).join(", ")}`);
    }
    return { detail: `${locked.length} bloccate, ${overdue.length} oltre i ${deleteDays} giorni (nessuna cancellata)` };
  });

  await hostedStep(steps, "avvisi-cancellazione", async () => {
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    const settings = await findPlatformSettings();
    if (!settings) throw new Error("Riga PlatformSettings mancante: impossibile leggere le impostazioni di cancellazione");
    // Con l'esecuzione spenta nessuna cancellazione avverra': un avviso direbbe il falso.
    if (!settings.deletionRunEnabled) return { detail: "esecuzione spenta: nessun avviso" };
    if (!deletionNoticesReady()) {
      return { ok: false, detail: "posta o APP_URL non pronti: nessun avviso, nessuna cancellazione" };
    }
    // Senza l'ora dell'accensione nessuna richiesta scaduta partirebbe: niente avvisi che direbbero il falso.
    const sinceMissing = settings.deletionRunEnabledSince === null;
    const targets: { sub: SubscriptionWithPlan; msLeft: number; since: Date | null; scheduledFor?: Date; requestedByOwner?: boolean }[] = [];
    // Senza l'ora dell'accensione nessun avviso di blocco sarebbe valido: non se ne manda (fallisce chiuso).
    const lockedSince = lockedNoticeSince(settings);
    if (settings.autoDeleteLocked && lockedSince) {
      for (const c of companies) {
        if (c.state !== "locked" || !c.lockedSince || c.sub.organizationId === DEFAULT_ORGANIZATION_ID) continue;
        targets.push({ sub: c.sub, msLeft: c.lockedSince.getTime() + settings.lockedDeleteDays * DAY_MS - now.getTime(), since: lockedSince });
      }
    }
    const scheduled = new Map((await listScheduledDeletions()).map((d) => [d.organizationId, d]));
    for (const c of companies) {
      const request = c.state === "deleting" ? scheduled.get(c.sub.organizationId) : undefined;
      const scheduledFor = request?.scheduledFor;
      if (scheduledFor && !sinceMissing && c.sub.organizationId !== DEFAULT_ORGANIZATION_ID) {
        targets.push({ sub: c.sub, msLeft: scheduledFor.getTime() - now.getTime(), since: settings.deletionRunEnabledSince, scheduledFor, requestedByOwner: request.origin === "owner" });
      }
    }
    let sent = 0;
    const failed: string[] = [];
    for (const t of targets) {
      const org = t.sub.organizationId;
      const previous: DeletionNoticeState = { days: t.sub.lastDeletionWarningDays, warnedAt: t.sub.deletionWarnedAt };
      const days = deletionNoticeThreshold(t.msLeft, previous, { overdueAllowed: true, since: t.since, now });
      if (days === null) continue;
      try {
        if (!(await claimDeletionNotice(org, days, previous))) continue;
        try {
          // Owner e membri: basta che un'email sia partita; l'errore di un gruppo non rimanda l'avviso all'altro.
          const reason = t.scheduledFor ? ("request" as const) : ("locked" as const);
          const notice = { organizationId: org, daysLeft: days, kind: "deletion" as const, at: now, reason, scheduledFor: t.msLeft > 0 ? t.scheduledFor : undefined, requestedByOwner: t.requestedByOwner };
          let queued = false;
          let error: unknown = null;
          for (const audience of ["owners", "members"] as const) {
            try {
              if (await announceSubscriptionWarning({ ...notice, audience })) queued = true;
            } catch (e) {
              error ??= e;
            }
          }
          if (!queued) throw error ?? new Error("nessun destinatario raggiunto");
          if (!(await confirmDeletionNotice(org, days, now))) {
            console.warn(`[cron] avviso di cancellazione ${days} giorni accodato ma non confermato per ${org}: il giro dopo lo rimanda`);
          }
          sent += 1;
        } catch (e) {
          await releaseDeletionNotice(org, days, previous);
          throw e;
        }
      } catch (e) {
        failed.push(`${org}: ${messageOf(e)}`);
      }
    }
    const head = `${sent} avvisi inviati`;
    return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
  });

  await step(steps, "registrazioni-scadute", async () => {
    // Dati personali di chi non ha confermato (email, nome): non si tengono oltre i 7 giorni dalla scadenza.
    const removed = await deleteExpiredPendingRegistrations(new Date(now.getTime() - PENDING_REGISTRATION_GRACE_DAYS * DAY_MS));
    return { detail: `${removed} registrazioni scadute tolte` };
  });

  await step(steps, "rate-limit", async () => {
    const removed = await pruneRateLimit();
    return { detail: `${removed} bucket scaduti tolti` };
  });

  await step(steps, "file-da-togliere", runPendingStorageOps);
  await step(steps, "persone-da-cancellare", () => runPendingUserErasures(now));
  await step(steps, "prove-legali-scadute", () => runLegalProofPrune(now));
  await step(steps, "account-senza-azienda", observeAccountsWithoutOrganization);

  // Ultimo: puo' durare e non ritarda gli altri passi.
  await hostedStep(steps, "cancellazioni", async () => {
    if (!companiesLoaded) return { ok: false, detail: "non eseguito: elenco aziende non disponibile" };
    const settings = await findPlatformSettings();
    if (!settings) throw new Error("Riga PlatformSettings mancante: impossibile leggere le impostazioni di cancellazione");
    if (!settings.deletionRunEnabled) {
      const waiting = (await listDueDeletions(now)).length;
      return { detail: `esecuzione spenta: ${waiting} richieste in attesa` };
    }
    const failed: string[] = [];
    let started = 0;
    // Chi e' diventato richiesta in questo giro con l'avviso riletto valido: (b) non rilegge l'avviso (writeRequest l'ha azzerato).
    const converted = new Set<string>();
    const results: string[] = [];
    const lockedSince = lockedNoticeSince(settings);
    // (a) blocchi oltre i giorni, con l'avviso finale valido: diventano richieste. Si decide su righe rilette, non sulla fotografia del passo aziende.
    if (settings.autoDeleteLocked && lockedSince) {
      for (const c of companies) {
        const org = c.sub.organizationId;
        if (c.state !== "locked" || org === DEFAULT_ORGANIZATION_ID) continue;
        try {
          const fresh = await findSubscriptionWithPlan(org);
          if (!fresh) continue;
          if (!lockedConversionDue(fresh, settings, now)) continue;
          // L'update di writeRequest e' condizionato a questo stesso avviso: una riattivazione arrivata dopo la rilettura lo azzera e la richiesta non parte.
          const w = await inTransaction((tx) =>
            writeRequest(tx, {
              organizationId: org,
              origin: "locked_expiry",
              requestedById: null,
              now,
              scheduledFor: now,
              allowSuspended: false,
              expectNotice: { days: 1, warnedAt: fresh.deletionWarnedAt! },
            }),
          );
          if (w.ok) {
            started += 1;
            converted.add(org);
          } else if (w.reason === "changed") {
            // Riattivata o con avvisi azzerati dopo la rilettura: e' il cancello che ha funzionato, non un errore.
            results.push(`${org}: cambiata durante il giro, non cancellata`);
          } else {
            console.warn(`[cron] blocco non convertito in cancellazione (${org}): ${w.reason}`);
            failed.push(`${org}: richiesta non scritta (${w.reason})`);
          }
        } catch (e) {
          failed.push(`${org}: ${messageOf(e)}`);
        }
      }
    }
    // (b) richieste con la data passata: solo con l'avviso finale valido dopo l'ultima accensione, riletto qui; una alla volta, la piu' vecchia prima.
    for (const d of await listDueDeletions(now)) {
      if (Date.now() >= tickStart + DELETION_BUDGET_MS) {
        results.push("tempo del giro finito");
        break;
      }
      const org = d.organizationId;
      if (org === DEFAULT_ORGANIZATION_ID) continue;
      // Una cancellazione gia' partita (punto di non ritorno) prosegue: l'avviso serve solo a iniziare.
      // Le richieste riapplicate dopo un ripristino (origin "restore") partono senza nuovo avviso: l'azienda era gia' stata cancellata e avvisata.
      if (!d.startedAt && !converted.has(org) && d.origin !== "restore") {
        const gate = requestStartGate(await findSubscriptionWithPlan(org), settings, now);
        if (gate === "since_missing") {
          failed.push(`${org}: deletionRunEnabledSince mancante, la richiesta non parte`);
          continue;
        }
        if (gate === "waiting") {
          results.push(`${org}: in attesa dell'avviso finale`);
          continue;
        }
      }
      try {
        const r = await runOrganizationDeletion(org, { now, deadline: tickStart + DELETION_BUDGET_MS });
        results.push(`${org}: ${r.outcome}`);
      } catch (e) {
        failed.push(`${org}: ${messageOf(e)}`);
      }
    }
    const head = `${started} blocchi in cancellazione; ${results.join(", ") || "nessuna richiesta da eseguire"}`;
    return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
  });

  return { steps };
}
