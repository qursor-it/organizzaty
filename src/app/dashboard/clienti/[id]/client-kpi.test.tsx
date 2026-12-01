// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ClientKpi } from "./client-kpi";

afterEach(cleanup);

function paginated<T>(items: T[]) {
  return { items, total: items.length, page: 1, pageSize: 50 };
}

describe("ClientKpi", () => {
  // Le liste economiche arrivano `null` quando la pagina non ha il permesso di
  // leggerle: il tile deve sparire, non mostrarsi a zero. I default di ruolo
  // sono per modulo (un member legge i preventivi ma non le fatture), quindi i
  // due tile si accendono in modo indipendente.
  it("mostra solo i tile economici dei moduli leggibili", () => {
    render(
      <ClientKpi
        projects={paginated([])}
        tasks={paginated([])}
        quotes={paginated([])}
        invoices={null}
      />,
    );

    expect(screen.getByText("Preventivi in corso")).toBeTruthy();
    expect(screen.queryByText("Da incassare")).toBeNull();
    // I due tile non economici restano a chiunque veda la scheda.
    expect(screen.getByText("Progetti attivi")).toBeTruthy();
    expect(screen.getByText("Task aperti")).toBeTruthy();
  });
});
