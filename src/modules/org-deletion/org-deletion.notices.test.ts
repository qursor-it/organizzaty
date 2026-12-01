import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ mail: vi.fn() }));
vi.mock("@/modules/mailer/mailer.service", () => ({ isMailConfigured: m.mail }));

import { deletionNoticesReady } from "./org-deletion.notices";

afterEach(() => vi.unstubAllEnvs());

describe("deletionNoticesReady", () => {
  it("vero con posta e APP_URL pubblico", () => {
    m.mail.mockReturnValue(true);
    vi.stubEnv("APP_URL", "https://app.example.it");
    expect(deletionNoticesReady()).toBe(true);
  });

  it("falso senza posta", () => {
    m.mail.mockReturnValue(false);
    vi.stubEnv("APP_URL", "https://app.example.it");
    expect(deletionNoticesReady()).toBe(false);
  });

  it.each(["", "http://app.example.it", "https://localhost:3000", "https://127.0.0.1"])("falso con APP_URL %j", (url) => {
    m.mail.mockReturnValue(true);
    vi.stubEnv("APP_URL", url);
    expect(deletionNoticesReady()).toBe(false);
  });
});
