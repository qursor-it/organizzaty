// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ReadOnlyProvider } from "@/components/read-only/read-only-context";
import { EventDialog } from "./event-dialog";

// Le server action del calendario (e quelle delle proposte, importate dal tab
// "Proposta di call") tirano dentro Prisma: qui interessa solo il form.
vi.mock("./actions", () => ({
  createEventAction: vi.fn(async () => ({})),
  updateEventAction: vi.fn(async () => ({})),
  deleteEventAction: vi.fn(async () => ({})),
}));
vi.mock("./proposte/actions", () => ({
  createProposalAction: vi.fn(async () => ({})),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// Stub jsdom per Radix (Dialog, Tabs, Popover del Combobox).
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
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

describe("EventDialog", () => {
  it("con fixedClientId il cliente è già deciso e il picker sparisce", () => {
    const { baseElement } = render(
      <EventDialog
        open
        onOpenChange={vi.fn()}
        mode={{ kind: "create" }}
        clients={[{ id: "c1", name: "Bianchi Arredamenti S.r.l." }]}
        users={[]}
        fixedClientId="c1"
      />,
    );

    expect(screen.queryByRole("combobox", { name: "Cliente" })).toBeNull();
    const hidden = baseElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="clientId"]',
    );
    expect(hidden?.value).toBe("c1");
  });

  it("con fixedProjectId manda l'id progetto come hidden input", () => {
    const { baseElement } = render(
      <EventDialog
        open
        onOpenChange={vi.fn()}
        mode={{ kind: "create" }}
        clients={[{ id: "c1", name: "Bianchi Arredamenti S.r.l." }]}
        users={[]}
        fixedProjectId="p1"
      />,
    );

    const hidden = baseElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="projectId"]',
    );
    expect(hidden?.value).toBe("p1");
  });

  it("senza fixedClientId il picker cliente resta", () => {
    render(
      <EventDialog
        open
        onOpenChange={vi.fn()}
        mode={{ kind: "create" }}
        clients={[{ id: "c1", name: "Bianchi Arredamenti S.r.l." }]}
        users={[]}
      />,
    );

    expect(screen.getByRole("combobox", { name: "Cliente" })).toBeTruthy();
  });

  it("in sola lettura lo switch di Google ed Elimina sono spenti", () => {
    render(
      <ReadOnlyProvider readOnly>
        <EventDialog
          open
          onOpenChange={vi.fn()}
          mode={{
            kind: "edit",
            event: {
              id: "e1",
              title: "Riunione",
              description: null,
              startAt: new Date("2026-10-14T08:00:00Z"),
              endAt: new Date("2026-10-14T09:00:00Z"),
              allDay: false,
              clientId: null,
              participantIds: [],
              externalGuestEmails: [],
            },
          }}
          clients={[]}
          users={[]}
        />
      </ReadOnlyProvider>,
    );

    expect((screen.getByRole("switch", { name: /Google Calendar/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Elimina" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
