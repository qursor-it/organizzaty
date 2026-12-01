// @vitest-environment jsdom
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ClientWithContacts } from "@/modules/clients/client.types";
import { ClientDetailsCard } from "./client-details-card";

// ClientForm monta RichField (editor collaborativo Yjs) e le server action del
// modulo clienti: qui interessa solo che il modal lo porti in pagina.
vi.mock("../client-form", () => ({
  ClientForm: () => <div data-testid="client-form" />,
}));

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
});

const client: ClientWithContacts = {
  id: "c1",
  organizationId: DEFAULT_ORGANIZATION_ID,
  name: "Bianchi Arredamenti S.r.l.",
  type: "company",
  status: "active",
  primaryEmail: "info@bianchi.it",
  phone: null,
  website: "https://bianchi.it",
  vatNumber: "IT01234567890",
  taxCode: null,
  addressLine1: "Via Ripamonti 88",
  addressLine2: null,
  city: "Milano",
  postalCode: "20141",
  province: "MI",
  country: "IT",
  notes: null,
  logoAttachmentId: null,
  createdById: null,
  updatedById: null,
  createdAt: new Date("2024-03-14T09:00:00Z"),
  updatedAt: new Date("2024-03-14T09:00:00Z"),
  deletedAt: null,
  contacts: [],
};

describe("ClientDetailsCard", () => {
  it("la matita apre il modal col form di modifica", async () => {
    render(<ClientDetailsCard client={client} manage />);
    expect(screen.queryByTestId("client-form")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Modifica dati cliente" }));

    expect(await screen.findByTestId("client-form")).toBeTruthy();
  });

  it("senza permesso di gestione non c'è modo di aprire il form", () => {
    render(<ClientDetailsCard client={client} manage={false} />);
    expect(screen.queryByRole("button", { name: "Modifica dati cliente" })).toBeNull();
    expect(screen.queryByTestId("client-form")).toBeNull();
  });
});
