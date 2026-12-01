// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { prefetch, push } = vi.hoisted(() => ({ prefetch: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, prefetch, replace: vi.fn() }),
  usePathname: () => "/dashboard/clienti",
  useSearchParams: () => new URLSearchParams(),
}));

// Il Link vero non prefetcha fuori da un build di produzione: qui serve solo
// vedere COSA gli passa la tabella. Il mock lo espone e non aggiunge altro.
vi.mock("next/link", () => ({
  default: ({
    prefetch: prefetchProp,
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { prefetch?: boolean | null }) => (
    <a href={String(href)} data-prefetch={String(prefetchProp)} {...rest}>
      {children}
    </a>
  ),
}));

import { ClientDataTable, type ClientRowData } from "./client-data-table";

afterEach(() => cleanup());
beforeEach(() => vi.clearAllMocks());

const clients: ClientRowData[] = [
  { id: "cl1", name: "Rossi Srl", emailOrVat: "info@rossi.it", city: "Milano", status: "active" },
  { id: "cl2", name: "Bianchi SpA", emailOrVat: "info@bianchi.it", city: "Roma", status: "active" },
];

function renderTable() {
  render(
    <ClientDataTable
      clients={clients}
      showRevenue={false}
      basePath="/dashboard/clienti"
      searchParams={{}}
      page={1}
      pageSize={20}
      total={2}
      search=""
      status=""
      statusOptions={[]}
    />,
  );
}

describe("ClientDataTable — prefetch dei link di riga", () => {
  // Ogni prefetch di una pagina dinamica fa girare sul server il layout intero
  // della dashboard: con 20 righe sono 20 render per ogni caricamento della
  // lista, quasi tutti per righe che l'utente non aprirà mai.
  it("i link delle righe non si prefetchano da soli al comparire nella pagina", () => {
    renderTable();

    for (const name of ["Rossi Srl", "Bianchi SpA"]) {
      expect(screen.getByRole("link", { name }).getAttribute("data-prefetch")).toBe("false");
    }
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("avvicinando il mouse a una riga si prefetcha solo quella", () => {
    renderTable();

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Bianchi SpA" }));

    expect(prefetch).toHaveBeenCalledExactlyOnceWith("/dashboard/clienti/cl2");
  });
});
