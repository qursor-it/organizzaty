// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ReadOnlyProvider, READ_ONLY_REASON } from "@/components/read-only/read-only-context";
import { EventQuickView } from "./event-quick-view";
import type { BoardEvent } from "./calendar-board";

vi.mock("./actions", () => ({ deleteEventAction: vi.fn(async () => {}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
});

const EVENT: BoardEvent = {
  id: "e1",
  title: "Riunione",
  description: null,
  startAt: new Date("2026-10-14T08:00:00Z"),
  endAt: new Date("2026-10-14T09:00:00Z"),
  allDay: false,
  clientId: null,
  clientName: null,
  participantIds: [],
  externalGuestEmails: [],
};

function renderQuickView(readOnly: boolean) {
  const anchor = document.createElement("div");
  document.body.appendChild(anchor);
  return render(
    <ReadOnlyProvider readOnly={readOnly}>
      <EventQuickView
        event={EVENT}
        anchorEl={anchor}
        open
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        users={[]}
        canManage
      />
    </ReadOnlyProvider>,
  );
}

describe("EventQuickView - sessione di sola lettura", () => {
  it("Google Calendar ed Elimina sono spenti con la ragione", () => {
    renderQuickView(true);
    for (const name of ["Google Calendar", "Elimina evento"]) {
      const btn = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(btn.title).toBe(READ_ONLY_REASON);
    }
  });

  it("senza sola lettura restano attivi", () => {
    renderQuickView(false);
    for (const name of ["Google Calendar", "Elimina evento"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(false);
    }
  });
});
