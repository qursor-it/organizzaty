// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ClientNotesSection } from "./client-notes-section";

// Il modale reale monta l'editor e le server action delle note: qui interessa
// solo che la tile lo apra sul cliente giusto.
vi.mock("@/app/dashboard/note/note-create-dialog", () => ({
  NoteCreateDialog: ({
    open,
    kind = "NOTE",
    fixedClientId,
  }: {
    open?: boolean;
    kind?: string;
    fixedClientId?: string;
  }) =>
    open ? (
      <div data-testid="create-dialog" data-kind={kind} data-client={fixedClientId} />
    ) : null,
}));
vi.mock("@/components/editor/presence-avatars", () => ({ PresenceAvatars: () => null }));
vi.mock("@/components/editor/presence-provider", () => ({
  PresenceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/app/dashboard/note/note-card-menu", () => ({ NoteCardMenu: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

describe("ClientNotesSection", () => {
  // Il modale è a caricamento differito (next/dynamic): compare appena il suo
  // chunk è pronto, da qui l'attesa.
  it("la tile «Nuova nota» apre il modale col cliente già impostato", async () => {
    render(
      <ClientNotesSection
        clientId="c1"
        notes={[]}
        actorId="u1"
        isPrivileged={false}
        userNames={{}}
      />,
    );

    expect(screen.queryByTestId("create-dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nuova nota" }));

    const dialog = await screen.findByTestId("create-dialog");
    expect(dialog.dataset.client).toBe("c1");
    expect(dialog.dataset.kind).toBe("NOTE");
  });

  it("nella sezione Knowledge base la tile apre il modale con cliente e kind fissati", async () => {
    render(
      <ClientNotesSection
        clientId="c1"
        kind="KNOWLEDGE"
        notes={[]}
        actorId="u1"
        isPrivileged={false}
        userNames={{}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Nuova voce" }));

    const dialog = await screen.findByTestId("create-dialog");
    expect(dialog.dataset.client).toBe("c1");
    expect(dialog.dataset.kind).toBe("KNOWLEDGE");
  });
});
