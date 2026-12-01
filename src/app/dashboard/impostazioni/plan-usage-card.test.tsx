// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { PlanUsage } from "@/modules/subscriptions/subscription.usage";
import { PlanUsageCard } from "./plan-usage-card";

afterEach(cleanup);

const GB = 1024 ** 3;
const usage = (patch: Partial<PlanUsage> = {}): PlanUsage => ({
  planName: "Team",
  provisional: false,
  state: "active",
  trialEndsAt: null,
  daysLeft: null,
  storage: { usedBytes: Math.round(9.9 * GB), limitBytes: 10 * GB },
  users: { used: 3, limit: 10 },
  ...patch,
});

describe("PlanUsageCard", () => {
  it("mostra fascia e i due contatori con la barra", () => {
    render(<PlanUsageCard usage={usage()} />);
    expect(screen.getByText("Team")).toBeTruthy();
    expect(screen.getByText("9,9 GB di 10 GB")).toBeTruthy();
    expect(screen.getByText("3 di 10 utenti")).toBeTruthy();
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
    expect(screen.queryByText("Valori di prova")).toBeNull();
  });

  it("segna i valori provvisori della fascia", () => {
    render(<PlanUsageCard usage={usage({ provisional: true })} />);
    expect(screen.getByText("Valori di prova")).toBeTruthy();
  });

  it("dove il limite e' null scrive nessun limite e non disegna la barra", () => {
    render(
      <PlanUsageCard
        usage={usage({
          storage: { usedBytes: GB, limitBytes: null },
          users: { used: 4, limit: null },
        })}
      />,
    );
    expect(screen.getByText("1 GB usati, nessun limite")).toBeTruthy();
    expect(screen.getByText("4, nessun limite")).toBeTruthy();
    expect(screen.queryAllByRole("progressbar")).toHaveLength(0);
  });

  it("in prova dice quanti giorni mancano", () => {
    render(<PlanUsageCard usage={usage({ state: "trial", trialEndsAt: new Date("2026-10-12T10:00:00Z"), daysLeft: 5 })} />);
    expect(screen.getByText(/Mancano 5 giorni/)).toBeTruthy();
    expect(screen.getByText(/in prova/)).toBeTruthy();
  });

});

