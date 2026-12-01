// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { CurrentUser } from "@/lib/auth";

vi.mock("@/modules/calendar/calendar.service", () => ({ listEvents: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({ resolveUserNames: vi.fn() }));

import { listEvents } from "@/modules/calendar/calendar.service";
import { resolveUserNames } from "@/modules/users/user.service";
import { ClientUpcomingEvents } from "./client-upcoming-events";

afterEach(cleanup);

function eventsWith(userIds: string[]) {
  return {
    items: [
      {
        id: "e1",
        title: "Call",
        startAt: new Date("2026-12-01T09:00:00Z"),
        allDay: false,
        description: null,
        externalGuestEmails: [],
        participants: userIds.map((userId) => ({ userId })),
      },
    ],
  } as never;
}

describe("ClientUpcomingEvents", () => {
  it("un partecipante che non e' piu' membro si vede come Ex membro, il disattivato col suo nome", async () => {
    vi.mocked(listEvents).mockResolvedValue(eventsWith(["off", "gone"]));
    vi.mocked(resolveUserNames).mockResolvedValue(new Map([["off", "Dina Disattiva"]]));
    render(await ClientUpcomingEvents({ actor: {} as CurrentUser, clientId: "c1" }));
    expect(screen.getByText("Dina Disattiva, Ex membro")).toBeTruthy();
  });

  it("se i nomi non si leggono non lancia: tutti Ex membro", async () => {
    vi.mocked(listEvents).mockResolvedValue(eventsWith(["gone"]));
    vi.mocked(resolveUserNames).mockRejectedValue(new Error("boom"));
    render(await ClientUpcomingEvents({ actor: {} as CurrentUser, clientId: "c1" }));
    expect(screen.getByText("Ex membro")).toBeTruthy();
  });
});
