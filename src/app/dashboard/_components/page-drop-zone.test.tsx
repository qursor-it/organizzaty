// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ActionResult } from "@/lib/action-result";
import { PageDropZone, type PageDropTarget } from "./page-drop-zone";
import { uploadAttachmentAction } from "./attachment-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("./attachment-actions", () => ({
  uploadAttachmentAction: vi.fn(() => Promise.resolve({ ok: true })),
}));

const logoAction = vi.fn<(fd: FormData) => Promise<ActionResult>>(() =>
  Promise.resolve({ ok: true }),
);

const logoTarget: PageDropTarget = {
  id: "logo",
  label: "Logo cliente",
  accept: ["image/png", "image/svg+xml"],
  single: true,
  action: logoAction,
  fields: { clientId: "c1" },
};

function drag(files: File[]) {
  return { dataTransfer: { files, types: ["Files"], dropEffect: "none" } };
}

function renderZone(targets?: PageDropTarget[]) {
  render(
    <PageDropZone entityType="client" entityId="c1" canUpload targets={targets}>
      <div data-testid="page">contenuto</div>
    </PageDropZone>,
  );
}

const png = new File(["x"], "logo.png", { type: "image/png" });
const pdf = new File(["x"], "doc.pdf", { type: "application/pdf" });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("PageDropZone", () => {
  it("senza destinazioni extra: un drop ovunque carica negli allegati", async () => {
    renderZone();
    const page = screen.getByTestId("page");
    fireEvent.dragEnter(page, drag([pdf]));
    fireEvent.drop(page, drag([pdf]));

    await waitFor(() => expect(uploadAttachmentAction).toHaveBeenCalledOnce());
    const fd = vi.mocked(uploadAttachmentAction).mock.calls[0][0];
    expect(fd.get("entityType")).toBe("client");
    expect(fd.get("file")).toBe(pdf);
  });

  it("con più destinazioni: il file va alla zona su cui lo si rilascia", async () => {
    renderZone([logoTarget]);
    fireEvent.dragEnter(screen.getByTestId("page"), drag([png]));
    fireEvent.drop(screen.getByRole("region", { name: "Logo cliente" }), drag([png]));

    await waitFor(() => expect(logoAction).toHaveBeenCalledOnce());
    const fd = logoAction.mock.calls[0][0];
    expect(fd.get("clientId")).toBe("c1");
    expect(fd.get("file")).toBe(png);
    expect(uploadAttachmentAction).not.toHaveBeenCalled();
    expect(screen.queryByTestId("page-drop-overlay")).toBeNull();
  });

  it("con più destinazioni: la zona Allegati carica negli allegati", async () => {
    renderZone([logoTarget]);
    fireEvent.dragEnter(screen.getByTestId("page"), drag([pdf]));
    fireEvent.drop(screen.getByRole("region", { name: "Allegati" }), drag([pdf]));

    await waitFor(() => expect(uploadAttachmentAction).toHaveBeenCalledOnce());
    expect(logoAction).not.toHaveBeenCalled();
  });

  it("con più destinazioni: un drop fuori dalle zone non carica niente", () => {
    renderZone([logoTarget]);
    fireEvent.dragEnter(screen.getByTestId("page"), drag([png]));
    fireEvent.drop(screen.getByTestId("page-drop-overlay"), drag([png]));

    expect(uploadAttachmentAction).not.toHaveBeenCalled();
    expect(logoAction).not.toHaveBeenCalled();
  });

  it("scarta i formati non ammessi e, se a file singolo, usa solo il primo", async () => {
    renderZone([logoTarget]);
    fireEvent.dragEnter(screen.getByTestId("page"), drag([pdf]));
    const zone = screen.getByRole("region", { name: "Logo cliente" });
    fireEvent.drop(zone, drag([pdf, png]));
    expect(logoAction).not.toHaveBeenCalled();

    fireEvent.dragEnter(screen.getByTestId("page"), drag([png, pdf]));
    fireEvent.drop(screen.getByRole("region", { name: "Logo cliente" }), drag([png, pdf]));
    await waitFor(() => expect(logoAction).toHaveBeenCalledOnce());
    expect(logoAction.mock.calls[0][0].get("file")).toBe(png);
  });

  it("ignora i drag senza file (es. un blocco dell'editor trascinato)", () => {
    renderZone([logoTarget]);
    const blockDrag = { dataTransfer: { files: [], types: ["text/html"], dropEffect: "none" } };
    fireEvent.dragEnter(screen.getByTestId("page"), blockDrag);

    expect(screen.queryByTestId("page-drop-overlay")).toBeNull();
  });
});
