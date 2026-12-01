// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Le action importano @/lib/auth (next-auth).
vi.mock("./attachment-actions", () => ({
  uploadAttachmentAction: vi.fn().mockResolvedValue({ ok: true }),
  deleteAttachmentAction: vi.fn().mockResolvedValue(undefined),
}));

import { AttachmentSection } from "./attachment-section";

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.clearAllMocks();
});

const PDF = { id: "a1", fileName: "contratto.pdf", mimeType: "application/pdf", fileSize: 1200 };

/**
 * Chi tiene gli allegati in stato client (il modal del task sulla kanban) non
 * vede il file nuovo con il solo router.refresh(): `onChanged` gli dice di
 * ricaricare (BOARD-48).
 */
describe("AttachmentSection – onChanged", () => {
  it("avvisa dopo un caricamento riuscito", async () => {
    const onChanged = vi.fn();
    const { container } = render(
      <AttachmentSection
        entityType="task"
        entityId="t1"
        attachments={[]}
        canUpload
        canDelete
        onChanged={onChanged}
      />,
    );
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["x"], "foto.png", { type: "image/png" });

    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("avvisa dopo un'eliminazione riuscita", async () => {
    const onChanged = vi.fn();
    render(
      <AttachmentSection
        entityType="task"
        entityId="t1"
        attachments={[PDF]}
        canUpload
        canDelete
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Elimina contratto.pdf" }));
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Elimina" }));
    });

    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
