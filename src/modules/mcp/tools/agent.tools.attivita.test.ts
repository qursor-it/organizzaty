import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/activities/activity.service");

import { createActivity, updateActivity } from "@/modules/activities/activity.service";
import type { ActivityItem } from "@/modules/activities/activity.types";
import type { AgentToolDef } from "./agent.toolkit";
import { buildAttivitaTools } from "./agent.tools.attivita";

/**
 * Adattatore del gruppo attività: cosa si offre a chi e la traduzione dei
 * campi italiani verso activity.service. La logica (ricorrenze, permessi sui
 * collegamenti) ha i suoi test nel modulo.
 */

const me: AuthUser = { id: "u1", role: Role.member, isActive: true };

const item = { id: "a1", title: "Backup", priority: "urgent", dayKey: "2026-11-09", time: "09:00", recurrence: "week:1", reminderAt: null, completedAt: null, task: null } as unknown as ActivityItem;

const byName = (tools: AgentToolDef[], name: string) => tools.find((t) => t.name === name)!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createActivity).mockResolvedValue(item);
  vi.mocked(updateActivity).mockResolvedValue(item);
});

describe("buildAttivitaTools", () => {
  it.each([
    [false, ["lista_attivita"]],
    [true, ["lista_attivita", "crea_attivita", "aggiorna_attivita", "promuovi_attivita_a_task"]],
  ])("canWrite=%s → %o", (canWrite, names) => {
    expect(buildAttivitaTools(me, canWrite).map((t) => t.name)).toEqual(names);
  });

  it("crea_attivita traduce priorità, promemoria e codice task", async () => {
    const res = await byName(buildAttivitaTools(me, true), "crea_attivita").execute({
      titolo: "Backup",
      giorno: "2026-11-09",
      ora: "09:00",
      priorita: "p1",
      ricorrenza: "week:1",
      promemoria: "2026-11-09 08:45",
      task: "HUB-12",
    });
    expect(createActivity).toHaveBeenCalledWith(me, expect.objectContaining({
      title: "Backup",
      dueDate: "2026-11-09",
      dueTime: "09:00",
      priority: "urgent",
      recurrence: "week:1",
      reminderAt: "2026-11-09T08:45",
      taskRef: "HUB-12",
    }));
    expect(res).toMatchObject({ creata: { priorita: "p1", ricorrenza: "Ogni settimana" } });
  });

  it("aggiorna_attivita: completata e null per togliere il promemoria; i campi assenti restano undefined", async () => {
    await byName(buildAttivitaTools(me, true), "aggiorna_attivita").execute({ attivitaId: "a1", completata: true, promemoria: null });
    expect(updateActivity).toHaveBeenCalledWith(me, "a1", expect.objectContaining({ completed: true, reminderAt: null, dueDate: undefined, title: undefined }));
  });
});
