import { afterEach, describe, expect, it, vi } from "vitest";
import { StorageUnavailableError } from "@/lib/errors";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn().mockResolvedValue({ id: "o1" }) }));
vi.mock("@/modules/attachments/attachment.service", () => ({
  uploadAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { uploadAttachment } from "@/modules/attachments/attachment.service";
import { uploadAttachmentAction } from "./attachment-actions";

function form(): FormData {
  const fd = new FormData();
  fd.set("entityType", "client");
  fd.set("entityId", "c1");
  fd.set("file", new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }));
  return fd;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("uploadAttachmentAction", () => {
  it("un errore del service torna come esito col suo messaggio, non lanciato", async () => {
    // Lanciato, in produzione Next ne nasconderebbe il messaggio.
    const failure = new StorageUnavailableError("Spazio su disco esaurito: il file non è stato salvato.");
    vi.mocked(uploadAttachment).mockRejectedValueOnce(failure);
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(uploadAttachmentAction(form())).resolves.toEqual({
      ok: false,
      error: failure.message,
    });
  });

  it("a buon fine: ok", async () => {
    await expect(uploadAttachmentAction(form())).resolves.toEqual({ ok: true });
  });
});
