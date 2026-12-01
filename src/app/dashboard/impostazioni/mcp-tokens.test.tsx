// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { generateMcpTokenAction } from "./actions";
import { McpTokens } from "./settings-form";

// Le server action tirano dentro Prisma: qui interessa solo la sezione.
vi.mock("./actions", () => ({
  generateMcpTokenAction: vi.fn(),
  revokeMcpTokenAction: vi.fn(),
  updateSettingsAction: vi.fn(),
}));

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.clearAllMocks();
});

const EMAIL = "claude+org-b@qursor.it";

describe("McpTokens senza service account", () => {
  it("non blocca: dice che verrà creato al primo token e l'owner può generare l'URL", async () => {
    vi.mocked(generateMcpTokenAction).mockResolvedValue({ url: "https://hub.test/api/mcp/k/hubm_abc" });
    render(<McpTokens tokens={[]} canIssue serviceAccountEmail={EMAIL} serviceAccountExists={false} />);

    expect(screen.queryByText(/Service account assente/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Crea service account" })).toBeNull();
    expect(screen.getByText(/verrà creato al primo token/)).toBeTruthy();
    expect(screen.getByText(EMAIL)).toBeTruthy();

    const button = screen.getByRole("button", { name: "Genera URL per claude.ai" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(button);
    });

    expect(generateMcpTokenAction).toHaveBeenCalledOnce();
    expect(screen.getByText("Copialo ora: l'URL contiene il token e non verrà mostrato di nuovo.")).toBeTruthy();
  });

  it("un non-owner vede lo stato ma non può emettere", () => {
    render(<McpTokens tokens={[]} canIssue={false} serviceAccountEmail={EMAIL} serviceAccountExists={false} />);

    expect((screen.getByRole("button", { name: "Genera URL per claude.ai" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Solo l'owner può emetterlo/)).toBeTruthy();
  });
});

describe("McpTokens con il service account già presente", () => {
  it("non annuncia nessuna creazione e mostra l'email dell'account", () => {
    render(<McpTokens tokens={[]} canIssue serviceAccountEmail={EMAIL} serviceAccountExists />);

    expect(screen.queryByText(/verrà creato/)).toBeNull();
    expect(screen.getByText(EMAIL)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Genera URL per claude.ai" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
