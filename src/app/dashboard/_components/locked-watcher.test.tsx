// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
const isLocked = vi.hoisted(() => vi.fn());
const pathname = vi.hoisted(() => ({ value: "/dashboard" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), usePathname: () => pathname.value }));
vi.mock("../locked-status", () => ({ isOrganizationLockedAction: isLocked }));

import { HostedFeaturesProvider } from "@/components/hosted-features";

import { LockedWatcher as Watcher } from "./locked-watcher";

const planLimits = { on: true };
function LockedWatcher() {
  return (
    <HostedFeaturesProvider value={{ planLimits: planLimits.on }}>
      <Watcher />
    </HostedFeaturesProvider>
  );
}

describe("LockedWatcher", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
    replace.mockReset();
    isLocked.mockReset();
    pathname.value = "/dashboard";
    planLimits.on = true;
  });
  afterEach(() => vi.useRealTimers());

  it("al caricamento non chiede niente (lo ha gia' fatto il layout)", () => {
    render(<LockedWatcher />);
    expect(isLocked).not.toHaveBeenCalled();
  });

  it("dopo 15 secondi, a un cambio di percorso, porta alla pagina di blocco se l'azienda e' bloccata", async () => {
    isLocked.mockResolvedValue(true);
    const view = render(<LockedWatcher />);
    vi.setSystemTime(new Date("2026-10-07T10:00:20Z"));
    pathname.value = "/dashboard/clienti";
    view.rerender(<LockedWatcher />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/bloccato"));
  });

  it("entro 15 secondi non richiede lo stato", () => {
    const view = render(<LockedWatcher />);
    vi.setSystemTime(new Date("2026-10-07T10:00:05Z"));
    pathname.value = "/dashboard/clienti";
    view.rerender(<LockedWatcher />);
    expect(isLocked).not.toHaveBeenCalled();
  });

  it("azienda scrivibile: nessun redirect", async () => {
    isLocked.mockResolvedValue(false);
    const view = render(<LockedWatcher />);
    vi.setSystemTime(new Date("2026-10-07T10:00:20Z"));
    pathname.value = "/dashboard/task";
    view.rerender(<LockedWatcher />);
    await waitFor(() => expect(isLocked).toHaveBeenCalledTimes(1));
    expect(replace).not.toHaveBeenCalled();
  });

  it("con planLimits spenta non chiede mai niente al server", () => {
    planLimits.on = false;
    const view = render(<LockedWatcher />);
    vi.setSystemTime(new Date("2026-10-07T10:00:20Z"));
    pathname.value = "/dashboard/clienti";
    view.rerender(<LockedWatcher />);
    expect(isLocked).not.toHaveBeenCalled();
  });
});
