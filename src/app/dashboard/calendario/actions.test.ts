import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/calendar/calendar.service", () => ({
  createEvent: vi.fn(),
  deleteEvent: vi.fn(),
  updateEvent: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createEvent } from "@/modules/calendar/calendar.service";
import { createEventAction } from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("createEventAction", () => {
  it("inoltra il projectId del form al service", async () => {
    vi.mocked(createEvent).mockResolvedValue({ id: "ev1" } as never);

    await createEventAction(
      {},
      form({
        title: "Call kickoff",
        startAt: "2026-01-10T09:00:00.000Z",
        endAt: "2026-01-10T10:00:00.000Z",
        clientId: "c1",
        projectId: "p1",
      }),
    );

    expect(createEvent).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ projectId: "p1" }),
    );
  });
});
