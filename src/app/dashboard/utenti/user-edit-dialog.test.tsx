// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("./actions", () => ({ updateUserAction: vi.fn(), updateUserModuleAccessAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { Role } from "@/generated/prisma/client";
import { TRIAL_EMAIL_CHANGE_MESSAGE } from "@/modules/users/user.trial-rules";
import { UserEditDialog } from "./user-edit-dialog";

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
  vi.clearAllMocks();
});

const user = {
  id: "u1",
  name: "Collega",
  email: "collega@example.it",
  role: Role.member,
  isActive: true,
  createdAt: new Date("2026-01-01"),
  discordUserId: null,
  googleCalendarEmail: null,
};

function show(emailLocked?: boolean) {
  render(
    <UserEditDialog user={user} open onClose={vi.fn()} actorIsOwner={false} emailLocked={emailLocked} moduleAccess={[]} />,
  );
  return screen.getByLabelText("Email") as HTMLInputElement;
}

describe("UserEditDialog, campo email", () => {
  it("azienda in prova da registrazione: il campo e' di sola lettura, con il motivo, ma viene inviato", () => {
    const email = show(true);
    expect(email.readOnly).toBe(true);
    // Un campo disabled non partirebbe con il form e l'email e' obbligatoria: deve restare readOnly.
    expect(email.disabled).toBe(false);
    expect(email.value).toBe("collega@example.it");
    expect(email.title).toBe(TRIAL_EMAIL_CHANGE_MESSAGE);
    expect(screen.getByText(TRIAL_EMAIL_CHANGE_MESSAGE)).toBeTruthy();
  });

  it("altrove: il campo si modifica e non compare nessun avviso", () => {
    const email = show();
    expect(email.readOnly).toBe(false);
    expect(email.disabled).toBe(false);
    expect(screen.queryByText(TRIAL_EMAIL_CHANGE_MESSAGE)).toBeNull();
  });
});
