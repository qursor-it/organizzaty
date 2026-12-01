import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/modules/settings/settings.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("./notification.repository");
// Mock parziale: `userTopic` è pura (serve reale per costruire l'aspettativa
// "user:<id>" nei test), solo `publishTopic` (rete verso il sidecar) va mockato.
vi.mock("@/lib/collab/publish", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/collab/publish")>();
  return { ...actual, publishTopic: vi.fn() };
});

import { Role } from "@/generated/prisma/client";
import { publishTopic } from "@/lib/collab/publish";
import { formatRome } from "@/lib/datetime";
import { currentOrganizationIdOrNull, withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import * as settingsRepo from "@/modules/settings/settings.repository";
import * as userRepo from "@/modules/users/user.repository";
import * as notificationRepo from "./notification.repository";
import { markReadSchema } from "./notification.schema";
import {
  listNotifications,
  markAllRead,
  markRead,
  notifyDiscord,
  notifyUsers,
  relativeAppPath,
  unreadCount,
} from "./notification.service";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import type {
  CallProposalConfirmedEvent,
  CallProposalCreatedEvent,
  CallProposalDeclinedEvent,
  CalendarEventParticipantsEvent,
  FileShareSubmissionReceivedEvent,
  MentionEvent,
  TaskAssignedEvent,
  TaskCommentEvent,
} from "./notification.types";

function fakeSettings(overrides: Partial<AppSettingsData> = {}): AppSettingsData {
  return {
    organizationId: "default-organization",
    brandName: "qursor",
    brandLogoUrl: null,
    brandLogoStorageKey: null,
    brandLogoMimeType: null,
    brandWebsite: null,
    brandEmail: null,
    brandPhone: null,
    timezone: "Europe/Rome",
    defaultCurrency: "EUR",
    locale: "it-IT",
    dateFormat: "DD/MM/YYYY",
    quoteNumberPrefix: "PRV",
    quoteNumberIncludeYear: true,
    quoteNumberNextSequence: 1,
    quoteDefaultTaxRate: 22,
    quoteDefaultValidityDays: 30,
    quoteFontFamily: "geist",
    marcaDaBolloAmount: 2,
    marcaDaBolloThreshold: 77.47,
    invoiceDefaultPrefix: "FT",
    invoiceDefaultPaymentDueDays: 30,
    invoiceDefaultNotes: null,
    invoicingMode: "professionista",
    invoiceCurrentYear: null,
    invoiceNextSequence: 1,
    companyLegalName: null,
    companyVatNumber: null,
    companyTaxCode: null,
    companyTaxRegime: "ordinario",
    companyContributoPrevidenzialeRate: 0,
    companySdi: null,
    companyPec: null,
    companyAddressLine1: null,
    companyAddressLine2: null,
    companyCity: null,
    companyPostalCode: null,
    companyProvince: null,
    companyCountry: null,
    companyIban: null,
    companyBankName: null,
    companyDefaultMoneyAccountId: null,
    appDisplayName: "HUB",
    taskAutoArchiveDays: 30,
    taskStaleReminderDays: 0,
    revenueGoalEnabled: false,
    revenueGoalAmount: null,
    revenueGoalDeadline: null,
    discordWebhookUrl: "https://discord.com/api/webhooks/x/y",
  mcpEnabled: null,
  disabledModules: [],
  discordEnabled: true,
    discordNotifyTaskAssigned: true,
    discordNotifyCalendarEvent: true,
    discordNotifyCallProposalCreated: true,
    discordNotifyCallProposalConfirmed: true,
    discordNotifyCallProposalDeclined: true,
  discordNotifyCallProposalSelected: true,
    discordNotifyTaskStale: true,
    discordNotifyLeadReceived: true,
    defaultTheme: "light",
    updatedAt: new Date(),
    updatedById: null,
    ...overrides,
  };
}

const taskAssignedEvent = {
  type: "task_assigned" as const,
  taskId: "t1",
  taskTitle: "Fare cose",
  taskCode: "HUB-1",
  taskUrl: "https://hub.qursor.it/dashboard/task/HUB-1",
  assignedToUserId: "u_assignee",
  assignedByUserId: "u_assigner",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
});

describe("notifyDiscord", () => {
  it("non chiama il webhook se le notifiche sono disattivate globalmente", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordEnabled: false }),
    );
    await notifyDiscord(taskAssignedEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("non chiama il webhook se l'evento specifico è disattivato", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyTaskAssigned: false }),
    );
    await notifyDiscord(taskAssignedEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("non chiama il webhook se l'URL non è configurato", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordWebhookUrl: null }),
    );
    await notifyDiscord(taskAssignedEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tagga l'utente con l'ID Discord quando configurato", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_assignee", name: "Mario", discordUserId: "111222333" },
      { id: "u_assigner", name: "Luigi", discordUserId: null },
    ]);

    await notifyDiscord(taskAssignedEvent);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("https://discord.com/api/webhooks/x/y");
    const body = JSON.parse((options as RequestInit).body as string);
    expect(body.content).toContain("<@111222333>");
    expect(body.content).toContain("HUB-1");
    expect(body.content).toContain("Luigi");
    expect(body.content).toContain("https://hub.qursor.it/dashboard/task/HUB-1");
  });

  it("usa il nome semplice se l'utente non ha un ID Discord configurato", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_assignee", name: "Mario", discordUserId: null },
      { id: "u_assigner", name: "Luigi", discordUserId: null },
    ]);

    await notifyDiscord(taskAssignedEvent);

    const [, options] = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse((options as RequestInit).body as string);
    expect(body.content).toContain("Mario");
    expect(body.content).not.toContain("<@");
  });

  it("è best-effort: non lancia se il webhook fallisce", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyDiscord(taskAssignedEvent)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("è best-effort: non lancia se la lettura impostazioni fallisce", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyDiscord(taskAssignedEvent)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

const calendarEvent = {
  type: "calendar_event_participants" as const,
  eventId: "ev1",
  eventTitle: "Riunione cliente",
  startAt: new Date("2026-07-10T09:00:00.000Z"),
  eventUrl: "https://hub.qursor.it/dashboard/calendario?event=ev1",
  participantUserIds: ["u_a", "u_b"],
  createdByUserId: "u_creator",
};

describe("notifyDiscord (calendar_event_participants)", () => {
  it("non chiama il webhook se il toggle evento è disattivato", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyCalendarEvent: false }),
    );
    await notifyDiscord(calendarEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tagga tutti i partecipanti passati (non tutto l'evento)", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_a", name: "Anna", discordUserId: "111" },
      { id: "u_b", name: "Bruno", discordUserId: null },
      { id: "u_creator", name: "Carla", discordUserId: null },
    ]);

    await notifyDiscord(calendarEvent);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [, options] = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse((options as RequestInit).body as string);
    expect(body.content).toContain("Riunione cliente");
    expect(body.content).toContain("<@111>");
    expect(body.content).toContain("Bruno");
    expect(body.content).toContain("Carla");
    expect(body.content).toContain("https://hub.qursor.it/dashboard/calendario?event=ev1");
  });
});

const proposalCreated = {
  type: "call_proposal_created" as const,
  proposalId: "cp1",
  proposalTitle: "Call scoping progetto",
  proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
  invitedUserIds: ["u_a"],
  createdByUserId: "u_creator",
};

const proposalConfirmed = {
  type: "call_proposal_confirmed" as const,
  proposalId: "cp1",
  proposalTitle: "Call scoping progetto",
  confirmedStartAt: new Date("2026-07-10T09:00:00.000Z"),
  proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
  invitedUserIds: ["u_a"],
  createdByUserId: "u_creator",
};

const proposalDeclined = {
  type: "call_proposal_declined" as const,
  proposalId: "cp1",
  proposalTitle: "Call scoping progetto",
  proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
  invitedUserIds: ["u_a"],
  createdByUserId: "u_creator",
};

describe("notifyDiscord (call proposals)", () => {
  beforeEach(() => {
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_a", name: "Anna", discordUserId: null },
      { id: "u_creator", name: "Carla", discordUserId: null },
    ]);
  });

  it("non chiama il webhook se il toggle specifico è disattivato, per event type (creata/confermata/rifiutata)", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyCallProposalCreated: false }),
    );
    await notifyDiscord(proposalCreated);
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyCallProposalConfirmed: false }),
    );
    await notifyDiscord(proposalConfirmed);
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyCallProposalDeclined: false }),
    );
    await notifyDiscord(proposalDeclined);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("notifica la creazione con link alla proposta e il rifiuto con il titolo", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());

    await notifyDiscord(proposalCreated);
    const [, createdOptions] = vi.mocked(fetch).mock.calls[0];
    const createdBody = JSON.parse((createdOptions as RequestInit).body as string);
    expect(createdBody.content).toContain("Call scoping progetto");
    expect(createdBody.content).toContain("/dashboard/calendario/proposte/cp1");

    await notifyDiscord(proposalDeclined);
    const [, declinedOptions] = vi.mocked(fetch).mock.calls[1];
    const declinedBody = JSON.parse((declinedOptions as RequestInit).body as string);
    expect(declinedBody.content).toContain("Call scoping progetto");
  });
});

const mentionEvent: MentionEvent = {
  type: "mention",
  entityType: "task",
  entityId: "t1",
  entityLabel: "Roadmap",
  url: "https://hub.qursor.it/dashboard/task/t1",
  mentionedUserIds: ["u_a"],
  actorUserId: "u_creator",
};

const taskCommentEvent: TaskCommentEvent = {
  type: "task_comment",
  taskId: "t1",
  taskTitle: "Fare cose",
  taskCode: "HUB-1",
  taskUrl: "https://hub.qursor.it/dashboard/task/HUB-1",
  commentId: "c1",
  snippet: "Ciao a tutti",
  assignedToUserId: "u_a",
  authorUserId: "u_creator",
};

const fileShareSubmissionEvent: FileShareSubmissionReceivedEvent = {
  type: "file_share_submission_received",
  submissionId: "sub1",
  shareId: "sh1",
  shareTitle: "Materiali progetto",
  uploaderName: "Studio Rossi",
  fileCount: 3,
  snippet: "Ecco i materiali richiesti",
  inboxUrl: "https://hub.qursor.it/dashboard/condivisioni?tab=ricevuti",
  recipientUserIds: ["u_a", "u_b"],
};

describe("notifyDiscord — mention, task_comment e file_share_submission_received sono in-app only", () => {
  it("mention: isEventEnabled false → mai su Discord, anche con le notifiche globalmente attive", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    await notifyDiscord(mentionEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("task_comment: isEventEnabled false → mai su Discord, anche con le notifiche globalmente attive", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    await notifyDiscord(taskCommentEvent);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("file_share_submission_received: isEventEnabled false → mai su Discord, anche con le notifiche globalmente attive", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    await notifyDiscord(fileShareSubmissionEvent);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("relativeAppPath", () => {
  it("estrae path+query+hash da un URL assoluto", () => {
    expect(relativeAppPath("https://hub.qursor.it/dashboard/task/HUB-1?x=1#c1")).toBe(
      "/dashboard/task/HUB-1?x=1#c1",
    );
  });

  it("lascia invariato un percorso già relativo", () => {
    expect(relativeAppPath("/dashboard/task/HUB-1")).toBe("/dashboard/task/HUB-1");
  });

  it("input non valido come URL → ritornato invariato, non lancia", () => {
    expect(() => relativeAppPath("non-un-url")).not.toThrow();
    expect(relativeAppPath("non-un-url")).toBe("non-un-url");
  });
});

describe("notifyUsers", () => {
  const taskAssigned: TaskAssignedEvent = {
    type: "task_assigned",
    taskId: "t1",
    taskTitle: "Fare cose",
    taskCode: "HUB-1",
    taskUrl: "https://hub.qursor.it/dashboard/task/HUB-1",
    assignedToUserId: "u_assignee",
    assignedByUserId: "u_assigner",
  };

  beforeEach(() => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordEnabled: false }),
    );
    vi.mocked(userRepo.filterActiveIds).mockImplementation(async (ids: string[]) => ids);
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_assigner", name: "Luigi", discordUserId: null },
    ]);
    vi.mocked(notificationRepo.insertMany).mockResolvedValue([]);
  });

  it("task_assigned: notifica solo l'assegnatario, titolo italiano, url reso relativo", async () => {
    vi.mocked(notificationRepo.insertMany).mockResolvedValue(["u_assignee"]);
    await notifyUsers(taskAssigned, { actorId: "u_assigner" });

    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_assignee"]);
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_assignee",
        type: "task_assigned",
        actorId: "u_assigner",
        title: "Luigi ti ha assegnato il task «HUB-1 — Fare cose»",
        url: "/dashboard/task/HUB-1",
        entityType: "task",
        entityId: "t1",
      }),
    ]);
  });

  it("esclude opts.actorId dai destinatari (nessun destinatario → niente query)", async () => {
    const event: TaskAssignedEvent = { ...taskAssigned, assignedToUserId: "u_assigner" };
    await notifyUsers(event, { actorId: "u_assigner" });
    expect(userRepo.filterActiveIds).not.toHaveBeenCalled();
    expect(notificationRepo.insertMany).not.toHaveBeenCalled();
  });

  it("filtra i destinatari non più attivi: nessuna riga scritta", async () => {
    vi.mocked(userRepo.filterActiveIds).mockResolvedValue([]);
    await notifyUsers(taskAssigned, { actorId: "u_assigner" });
    expect(notificationRepo.insertMany).not.toHaveBeenCalled();
  });

  it("mention: destinatari = mentionedUserIds, titolo attribuito all'autore", async () => {
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_creator", name: "Marco", discordUserId: null },
    ]);
    await notifyUsers(mentionEvent, { actorId: "u_creator" });
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_a"]);
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_a",
        type: "mention",
        actorId: "u_creator",
        title: "«Marco» ti ha menzionato in «Roadmap»",
        url: "/dashboard/task/t1",
      }),
    ]);
  });

  it("mention: esclude opts.actorId se compare tra i mentionedUserIds (self-mention)", async () => {
    const event: MentionEvent = { ...mentionEvent, mentionedUserIds: ["u_creator", "u_b"] };
    await notifyUsers(event, { actorId: "u_creator" });
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_b"]);
  });

  it("task_comment: notifica solo l'assegnatario, con lo snippet dell'evento", async () => {
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_creator", name: "Anna", discordUserId: null },
    ]);
    await notifyUsers(taskCommentEvent, { actorId: "u_creator" });
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_a",
        type: "task_comment",
        snippet: "Ciao a tutti",
        title: "Anna ha commentato «HUB-1 — Fare cose»",
      }),
    ]);
  });

  it("calendar_event_participants produce righe Notification di tipo calendar_event_added", async () => {
    const event: CalendarEventParticipantsEvent = {
      type: "calendar_event_participants",
      eventId: "ev1",
      eventTitle: "Riunione cliente",
      startAt: new Date("2026-07-10T09:00:00.000Z"),
      eventUrl: "https://hub.qursor.it/dashboard/calendario?event=ev1",
      participantUserIds: ["u_a"],
      createdByUserId: "u_creator",
    };
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_creator", name: "Carla", discordUserId: null },
    ]);
    await notifyUsers(event, { actorId: "u_creator" });
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_a",
        type: "calendar_event_added",
        title: "Carla ti ha aggiunto all'evento «Riunione cliente»",
        entityType: "calendar_event",
        entityId: "ev1",
      }),
    ]);
  });

  it("call_proposal_created/confirmed/declined: destinatari e titolo corretti per event type", async () => {
    // created: notifica solo gli invitati, titolo attribuito al creatore.
    const created: CallProposalCreatedEvent = {
      type: "call_proposal_created",
      proposalId: "cp1",
      proposalTitle: "Call scoping",
      proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
      invitedUserIds: ["u_a"],
      createdByUserId: "u_creator",
    };
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([
      { id: "u_creator", name: "Carla", discordUserId: null },
    ]);
    await notifyUsers(created, { actorId: "u_creator" });
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_a"]);
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_a",
        type: "call_proposal_created",
        title: "Carla ha proposto una call: «Call scoping»",
      }),
    ]);

    // confirmed: notifica invitati + organizzatore (unione), titolo con data.
    const confirmed: CallProposalConfirmedEvent = {
      type: "call_proposal_confirmed",
      proposalId: "cp1",
      proposalTitle: "Call scoping",
      confirmedStartAt: new Date("2026-07-10T09:00:00.000Z"),
      proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
      invitedUserIds: ["u_a"],
      createdByUserId: "u_creator",
    };
    const when = formatRome(confirmed.confirmedStartAt, {
      weekday: "short",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    await notifyUsers(confirmed);
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_a", "u_creator"]);
    expect(notificationRepo.insertMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          type: "call_proposal_confirmed",
          title: `Call confermata: «Call scoping» — ${when}`,
        }),
      ]),
    );

    // declined: notifica invitati + organizzatore (unione), titolo lockato.
    const declined: CallProposalDeclinedEvent = {
      type: "call_proposal_declined",
      proposalId: "cp1",
      proposalTitle: "Call scoping",
      proposalUrl: "https://hub.qursor.it/dashboard/calendario/proposte/cp1",
      invitedUserIds: ["u_a"],
      createdByUserId: "u_creator",
    };
    await notifyUsers(declined);
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_a", "u_creator"]);
    expect(notificationRepo.insertMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          type: "call_proposal_declined",
          title: "Nessun orario disponibile per «Call scoping»",
        }),
      ]),
    );
  });

  it("file_share_submission_received: destinatari = recipientUserIds, nessun attore, url inbox relativo", async () => {
    await notifyUsers(fileShareSubmissionEvent);

    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["u_a", "u_b"]);
    // actorIdFor → null: nessuna risoluzione nome attore (l'emittente è un esterno).
    expect(userRepo.findNotificationProfiles).not.toHaveBeenCalled();
    expect(notificationRepo.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "u_a",
        type: "file_share_submission_received",
        actorId: null,
        title: "«Studio Rossi» ha inviato 3 file — «Materiali progetto»",
        snippet: "Ecco i materiali richiesti",
        url: "/dashboard/condivisioni?tab=ricevuti",
        entityType: "file_share_submission",
        entityId: "sub1",
      }),
      expect.objectContaining({ userId: "u_b", actorId: null }),
    ]);
  });

  it("pubblica il bump SSE (userTopic) solo per gli userId effettivamente inseriti", async () => {
    vi.mocked(notificationRepo.insertMany).mockResolvedValue(["u_assignee"]);
    await notifyUsers(taskAssigned, { actorId: "u_assigner" });
    expect(publishTopic).toHaveBeenCalledTimes(1);
    expect(publishTopic).toHaveBeenCalledWith("user:u_assignee");
  });

  it("è best-effort: non lancia se insertMany fallisce, e non impedisce il resto del flusso", async () => {
    vi.mocked(notificationRepo.insertMany).mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyUsers(taskAssigned, { actorId: "u_assigner" })).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    expect(publishTopic).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("è best-effort: non lancia se filterActiveIds fallisce", async () => {
    vi.mocked(userRepo.filterActiveIds).mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyUsers(taskAssigned, { actorId: "u_assigner" })).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("chiama sempre notifyDiscord (comportamento Discord invariato) indipendentemente dall'esito in-app", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      fakeSettings({ discordNotifyTaskAssigned: true }),
    );
    await withOrganization("org-test", () => notifyUsers(taskAssigned, { actorId: "u_assigner" }));
    // notifyDiscord è fire-and-forget (void, non più await-ato da notifyUsers:
    // un webhook lento non deve far attendere chi ha chiamato notifyUsers) —
    // il fetch parte comunque, solo non prima che notifyUsers sia risolta.
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  });
});

describe("listNotifications / unreadCount / markRead / markAllRead — permessi e scoping", () => {
  const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
  const inactiveUser: AuthUser = { id: "i1", role: Role.member, isActive: false };

  it("utente disattivato → PermissionDeniedError su tutte le operazioni", async () => {
    await expect(listNotifications(inactiveUser, {})).rejects.toThrow();
    await expect(unreadCount(inactiveUser)).rejects.toThrow();
    await expect(markRead(inactiveUser, { id: "n1" })).rejects.toThrow();
    await expect(markAllRead(inactiveUser)).rejects.toThrow();
  });

  it("listNotifications: chiama il repo scoped su actor.id con la paginazione di default", async () => {
    vi.mocked(notificationRepo.listForUser).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    await listNotifications(owner, {});
    expect(notificationRepo.listForUser).toHaveBeenCalledWith(
      "o1",
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("listNotifications: pageSize oltre il massimo (50) viene rifiutato", async () => {
    await expect(listNotifications(owner, { pageSize: 51 })).rejects.toThrow();
  });

  it("listNotifications: unreadOnly='false' da query string resta false (non true)", async () => {
    vi.mocked(notificationRepo.listForUser).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    await listNotifications(owner, { unreadOnly: "false" });
    expect(notificationRepo.listForUser).toHaveBeenCalledWith(
      "o1",
      expect.objectContaining({ unreadOnly: false }),
    );
  });

  it("unreadCount: chiama il repo scoped su actor.id", async () => {
    vi.mocked(notificationRepo.countUnread).mockResolvedValue(3);
    await expect(unreadCount(owner)).resolves.toBe(3);
    expect(notificationRepo.countUnread).toHaveBeenCalledWith("o1");
  });

  it("markRead: chiama il repo scoped su actor.id + id validato", async () => {
    vi.mocked(notificationRepo.markRead).mockResolvedValue(true);
    await expect(markRead(owner, { id: "n1" })).resolves.toBe(true);
    expect(notificationRepo.markRead).toHaveBeenCalledWith("o1", "n1");
  });

  it("markRead: id mancante → errore di validazione", async () => {
    await expect(markRead(owner, {})).rejects.toThrow();
  });

  it("markAllRead: chiama il repo scoped su actor.id", async () => {
    vi.mocked(notificationRepo.markAllRead).mockResolvedValue(5);
    await expect(markAllRead(owner)).resolves.toBe(5);
    expect(notificationRepo.markAllRead).toHaveBeenCalledWith("o1");
  });
});

// I casi di listNotificationsSchema (default di paginazione, pageSize>50,
// unreadOnly='false' non coercizzato a true) sono già coperti end-to-end dai
// test di listNotifications sopra, che passano dagli stessi identici input
// attraverso il service reale — vedi describe più sopra.

describe("markReadSchema", () => {
  it("id vuoto → errore", () => {
    expect(() => markReadSchema.parse({ id: "" })).toThrow();
  });

  it("id valido → passa", () => {
    expect(markReadSchema.parse({ id: "n1" })).toEqual({ id: "n1" });
  });
});

describe("notifyUsers: Discord nell'azienda catturata", () => {
  it("il webhook parte dentro l'azienda di chi ha generato l'evento, anche se non è atteso", async () => {
    vi.mocked(userRepo.filterActiveIds).mockImplementation(async (ids: string[]) => ids);
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([]);
    vi.mocked(notificationRepo.insertMany).mockResolvedValue([]);
    let lettaDaDiscord: string | null = null;
    vi.mocked(settingsRepo.getOrCreate).mockImplementation(async () => {
      lettaDaDiscord = await currentOrganizationIdOrNull();
      return fakeSettings();
    });

    await withOrganization("org-non-default", () => notifyUsers(taskAssignedEvent));

    await vi.waitFor(() => expect(lettaDaDiscord).toBe("org-non-default"));
  });
});

describe("notifyDiscord (lead_form_received)", () => {
  const leadReceived = {
    type: "lead_form_received" as const,
    leadId: "l1",
    leadName: "Anna Bianchi (ACME)",
    source: "qursor.it",
    leadUrl: "https://hub.qursor.it/dashboard/lead/l1",
  };

  it("col toggle acceso manda sorgente, nome e link del lead", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings());
    vi.mocked(userRepo.findNotificationProfiles).mockResolvedValue([]);
    await notifyDiscord(leadReceived);
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string);
    expect(body.content).toBe(
      "🧲 Nuovo lead dal form di **qursor.it**: **Anna Bianchi (ACME)**\nhttps://hub.qursor.it/dashboard/lead/l1",
    );
  });

  it("col toggle spento non chiama il webhook", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(fakeSettings({ discordNotifyLeadReceived: false }));
    await notifyDiscord(leadReceived);
    expect(fetch).not.toHaveBeenCalled();
  });
});
