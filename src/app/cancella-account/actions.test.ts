import { beforeEach, describe, expect, it, vi } from "vitest";

const { request, afterJobs } = vi.hoisted(() => ({ request: vi.fn(), afterJobs: [] as Array<() => Promise<void>> }));
vi.mock("@/modules/account-erasure/account-erasure.service", () => ({ requestAccountErasure: request }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "9.9.9.9" }) }));
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void afterJobs.push(work) }));

import { requestAccountErasureAction } from "./actions";

function form(email: string) {
  const f = new FormData();
  f.set("email", email);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  request.mockResolvedValue({ ok: true });
});

describe("requestAccountErasureAction", () => {
  it("risponde sempre sent e passa email, IP e il differito legato ad after()", async () => {
    expect(await requestAccountErasureAction({}, form("a@b.it"))).toEqual({ sent: true });
    const [email, ip, defer] = request.mock.calls[0]!;
    expect(email).toBe("a@b.it");
    expect(ip).toBe("9.9.9.9");
    const job = vi.fn(async () => {});
    defer(job);
    expect(afterJobs).toContain(job);
  });

});
