// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { pickActiveSection } from "../../_components/section-nav";
import { ClientSectionNav } from "./client-section-nav";

afterEach(cleanup);

const ALL_ALLOWED = {
  canQuotes: true,
  canInvoices: true,
  canPayments: true,
  canRecurringIncomes: true,
  canActivity: true,
  canShares: true,
  canEvents: true,
};

describe("ClientSectionNav", () => {
  // Un chip che punta a una card che la pagina non renderizza porterebbe a
  // un'ancora inesistente: le sezioni facoltative seguono gli stessi flag.
  it("mostra solo le sezioni effettivamente in pagina", () => {
    render(
      <ClientSectionNav
        {...ALL_ALLOWED}
        canInvoices={false}
        canPayments={false}
        canRecurringIncomes={false}
        canShares={false}
        canEvents={false}
      />,
    );

    expect(screen.getByRole("link", { name: "Preventivi" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Fatture" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Incassi" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Ricorrenti" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Condivisioni" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Eventi" })).toBeNull();
    // Le sezioni che ci sono per chiunque veda la scheda restano.
    expect(screen.getByRole("link", { name: "Timeline" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Dati" })).toBeTruthy();
  });

  it("ogni chip porta all'ancora della sua sezione", () => {
    render(<ClientSectionNav {...ALL_ALLOWED} />);

    expect(screen.getByRole("link", { name: "Timeline" }).getAttribute("href")).toBe(
      "#timeline",
    );
    expect(screen.getByRole("link", { name: "Attività" }).getAttribute("href")).toBe(
      "#attivita",
    );
    expect(screen.getByRole("link", { name: "Incassi" }).getAttribute("href")).toBe(
      "#incassi",
    );
  });

  // Le ancore delle ultime sezioni non arrivano mai alla linea di lettura (la
  // pagina finisce prima), quindi scorrendo non si accenderebbero mai: il tap
  // resta l'unico modo di dire "sono qui" e deve bastare.
  it("il tap accende la chip toccata", () => {
    render(<ClientSectionNav {...ALL_ALLOWED} />);
    const tag = screen.getByRole("link", { name: "Tag" });
    expect(tag.getAttribute("aria-current")).toBeNull();

    fireEvent.click(tag);

    expect(tag.getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Timeline" }).getAttribute("aria-current")).toBeNull();
  });
});

describe("pickActiveSection", () => {
  // Posizioni in pixel dal bordo alto della finestra: la linea di lettura sta a
  // 96px, sopra è "già passata", sotto è "non ancora arrivata".
  const anchors = [
    { id: "timeline", top: -400 },
    { id: "note", top: 40 },
    { id: "allegati", top: 500 },
    { id: "tag", top: 900 },
  ];

  it.each([
    ["l'ultima ancora sopra la linea", anchors, "note"],
    [
      "nessuna sezione quando sono tutte sotto la linea",
      [
        { id: "timeline", top: 300 },
        { id: "note", top: 700 },
      ],
      null,
    ],
    ["niente da scegliere senza ancore", [], null],
  ])("in mezzo alla pagina sceglie %s", (_caso, lista, atteso) => {
    expect(pickActiveSection(lista, false)).toBe(atteso);
  });

  // Il caso che rendeva Allegati/Eventi/Tag chip morte: le loro ancore restano
  // sotto la linea di lettura anche a scroll esaurito.
  it("a fondo pagina sceglie l'ultima sezione, anche se la sua ancora è sotto la linea", () => {
    expect(pickActiveSection(anchors, true)).toBe("tag");
  });
});
