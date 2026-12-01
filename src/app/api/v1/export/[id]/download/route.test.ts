import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError, GoneError, NotFoundError, PermissionDeniedError } from "@/lib/errors";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn().mockResolvedValue({ id: "u1" }) }));
vi.mock("@/modules/exports/export.service", () => ({ getExportDownload: vi.fn() }));

import { getExportDownload } from "@/modules/exports/export.service";
import { GET } from "./route";

const call = () => GET(new Request("http://test/api/v1/export/j1/download"), { params: Promise.resolve({ id: "j1" }) });

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/export/[id]/download (unit)", () => {
  it("stream: 200 con i byte e le intestazioni di download", async () => {
    const bytes = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes);
        c.close();
      },
    });
    vi.mocked(getExportDownload).mockResolvedValue({ kind: "stream", stream, fileName: "Organizzaty-dati-2026-10-05.zip" });
    const res = await call();
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Organizzaty-dati-2026-10-05.zip"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("redirect: 302 verso il link firmato", async () => {
    vi.mocked(getExportDownload).mockResolvedValue({ kind: "redirect", url: "https://storage.test/x.zip" });
    const res = await call();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://storage.test/x.zip");
  });

  it.each([
    [new NotFoundError("x"), 404],
    [new PermissionDeniedError("x"), 403],
    [new ConflictError("x"), 409],
    [new GoneError("x"), 410],
  ])("errore %#: passa da handleApiError", async (error, status) => {
    vi.mocked(getExportDownload).mockRejectedValue(error);
    expect((await call()).status).toBe(status);
  });
});
