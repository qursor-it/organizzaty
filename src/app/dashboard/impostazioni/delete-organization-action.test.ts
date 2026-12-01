import { afterEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn().mockResolvedValue({ id: "o1" });
const requestDeletion = vi.fn();
const redirect = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
vi.mock("@/lib/auth", () => ({ requireUser: (o: unknown) => requireUser(o) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/org-deletion/org-deletion.service", () => ({ requestOrganizationDeletion: (...a: unknown[]) => requestDeletion(...a) }));
vi.mock("@/modules/settings/settings.service", () => ({}));
vi.mock("@/modules/invoices/invoicing-mode.service", () => ({}));
vi.mock("@/modules/api-tokens/apitoken.service", () => ({}));
vi.mock("@/modules/support/support.service", () => ({}));
vi.mock("@/modules/agent/agent.keys", () => ({}));

async function load() {
  vi.resetModules();
  return (await import("./actions")).requestOrganizationDeletionAction;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("requestOrganizationDeletionAction", () => {
  it("chiama il service con i campi e poi va a /bloccato", async () => {
    const run = await load();
    requestDeletion.mockResolvedValue({ scheduledFor: new Date() });
    await expect(run({ confirmName: "Acme", password: "x" })).rejects.toThrow("REDIRECT:/bloccato");
    expect(requireUser).toHaveBeenCalledWith({ allowLocked: true });
    expect(requestDeletion).toHaveBeenCalledWith({ id: "o1" }, { confirmName: "Acme", password: "x" });
  });

  it("se il service rifiuta restituisce l'errore e non reindirizza", async () => {
    const run = await load();
    const { ValidationError } = await import("@/lib/errors");
    requestDeletion.mockRejectedValue(new ValidationError("Password non corretta"));
    const result = await run({ confirmName: "Acme", password: "no" });
    expect(result).toMatchObject({ ok: false, error: "Password non corretta" });
    expect(redirect).not.toHaveBeenCalled();
  });

});
