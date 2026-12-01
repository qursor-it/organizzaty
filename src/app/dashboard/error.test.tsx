// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
const isLocked = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./locked-status", () => ({ isOrganizationLockedAction: isLocked }));
vi.mock("@/components/errors/error-fallback", () => ({ ErrorFallback: () => <div>fallback</div> }));

import { HostedFeaturesProvider } from "@/components/hosted-features";

import Dashboard from "./error";

const planLimits = { on: true };
function DashboardError(props: React.ComponentProps<typeof Dashboard>) {
  return (
    <HostedFeaturesProvider value={{ planLimits: planLimits.on }}>
      <Dashboard {...props} />
    </HostedFeaturesProvider>
  );
}

const generic = Object.assign(new Error("An error occurred in the Server Components render."), { digest: "123" });

describe("DashboardError", () => {
  beforeEach(() => {
    replace.mockReset();
    isLocked.mockReset();
    planLimits.on = true;
  });

  it("errore anonimo di produzione e azienda bloccata: porta alla pagina di blocco", async () => {
    isLocked.mockResolvedValue(true);
    render(<DashboardError error={generic} reset={() => {}} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/bloccato"));
  });

  it("errore anonimo e azienda scrivibile: resta il fallback", async () => {
    isLocked.mockResolvedValue(false);
    const view = render(<DashboardError error={generic} reset={() => {}} />);
    await waitFor(() => expect(isLocked).toHaveBeenCalledTimes(1));
    expect(replace).not.toHaveBeenCalled();
    expect(view.getByText("fallback")).toBeTruthy();
  });

  it("errore riconosciuto: porta alla pagina di blocco senza interrogare il server", async () => {
    const error = Object.assign(new Error("x"), { name: "OrganizationLockedError" });
    render(<DashboardError error={error} reset={() => {}} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/bloccato"));
    expect(isLocked).not.toHaveBeenCalled();
  });

  it("la lettura dello stato che fallisce non rompe il fallback", async () => {
    isLocked.mockRejectedValue(new Error("rete"));
    const view = render(<DashboardError error={generic} reset={() => {}} />);
    await waitFor(() => expect(isLocked).toHaveBeenCalled());
    expect(view.getByText("fallback")).toBeTruthy();
  });

  it("senza fasce di piano non interroga il server e mostra il fallback", () => {
    planLimits.on = false;
    const view = render(<DashboardError error={generic} reset={() => {}} />);
    expect(isLocked).not.toHaveBeenCalled();
    expect(view.getByText("fallback")).toBeTruthy();
  });

  it("rifiuto di sola lettura del supporto: nessuna domanda al server, il messaggio lo rende ErrorFallback", () => {
    const view = render(<DashboardError error={new Error("Sei in modalità supporto: sola lettura")} reset={() => {}} />);
    expect(view.getByText("fallback")).toBeTruthy();
    expect(isLocked).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
