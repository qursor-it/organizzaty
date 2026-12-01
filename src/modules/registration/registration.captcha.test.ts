import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captchaSiteKey, isCaptchaEnabled, resetCaptchaWarning, verifyCaptcha } from "./registration.captcha";

const SECRET = "segreta-0x4AAAA-non-pubblicare";

function enable() {
  vi.stubEnv("CAPTCHA_PROVIDER", "turnstile");
  vi.stubEnv("CAPTCHA_SITE_KEY", "sito-1x0000");
  vi.stubEnv("CAPTCHA_SECRET_KEY", SECRET);
}

function reply(body: unknown, init?: { status?: number }) {
  return new Response(JSON.stringify(body), { status: init?.status ?? 200, headers: { "content-type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetCaptchaWarning();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("CAPTCHA spento", () => {
  it.each([
    ["senza provider", { CAPTCHA_PROVIDER: "", CAPTCHA_SITE_KEY: "a", CAPTCHA_SECRET_KEY: "b" }],
    ["provider sconosciuto", { CAPTCHA_PROVIDER: "altro", CAPTCHA_SITE_KEY: "a", CAPTCHA_SECRET_KEY: "b" }],
    ["manca la chiave del sito", { CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SITE_KEY: "", CAPTCHA_SECRET_KEY: "b" }],
    ["manca la chiave segreta", { CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SITE_KEY: "a", CAPTCHA_SECRET_KEY: "" }],
    ["chiavi di soli spazi", { CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SITE_KEY: "  ", CAPTCHA_SECRET_KEY: "b" }],
  ])("%s: spento, vero senza rete, nessuna chiave per il widget", async (_nome, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(isCaptchaEnabled()).toBe(false);
    expect(captchaSiteKey()).toBeNull();
    expect(await verifyCaptcha(undefined, "1.2.3.4")).toBe(true);
    expect(await verifyCaptcha("qualsiasi", "1.2.3.4")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("CAPTCHA: valore del provider e avvisi", () => {
  it("il provider si legge in minuscolo e senza spazi", () => {
    vi.stubEnv("CAPTCHA_PROVIDER", "  Turnstile ");
    vi.stubEnv("CAPTCHA_SITE_KEY", "a");
    vi.stubEnv("CAPTCHA_SECRET_KEY", "b");
    expect(isCaptchaEnabled()).toBe(true);
  });

  it("vuoto: spento senza avvisi", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("CAPTCHA_PROVIDER", "");
    isCaptchaEnabled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("provider sconosciuto o chiave mancante: un solo avviso per processo, senza chiavi", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("CAPTCHA_PROVIDER", "altro");
    vi.stubEnv("CAPTCHA_SITE_KEY", "chiave-sito-xyz");
    vi.stubEnv("CAPTCHA_SECRET_KEY", SECRET);
    isCaptchaEnabled();
    isCaptchaEnabled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("CAPTCHA_PROVIDER");
    resetCaptchaWarning();
    vi.stubEnv("CAPTCHA_PROVIDER", "turnstile");
    vi.stubEnv("CAPTCHA_SECRET_KEY", "");
    isCaptchaEnabled();
    isCaptchaEnabled();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1]![0])).toContain("CAPTCHA_SECRET_KEY");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("chiave-sito-xyz");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
    warn.mockRestore();
  });
});

describe("CAPTCHA acceso (Turnstile con fetch finto)", () => {
  beforeEach(enable);

  it("e' acceso e espone solo la chiave del sito", () => {
    expect(isCaptchaEnabled()).toBe(true);
    expect(captchaSiteKey()).toBe("sito-1x0000");
  });

  it("token buono: ok, con la chiamata giusta", async () => {
    fetchMock.mockResolvedValue(reply({ success: true }));
    expect(await verifyCaptcha("tok-buono", "1.2.3.4")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("secret")).toBe(SECRET);
    expect(body.get("response")).toBe("tok-buono");
    expect(body.get("remoteip")).toBe("1.2.3.4");
  });

  it("IP sconosciuto: non viene mandato", async () => {
    fetchMock.mockResolvedValue(reply({ success: true }));
    await verifyCaptcha("tok", "unknown");
    expect(new URLSearchParams(String(fetchMock.mock.calls[0]![1].body)).has("remoteip")).toBe(false);
  });

  it("token cattivo o scaduto: rifiutato", async () => {
    fetchMock.mockResolvedValue(reply({ success: false, "error-codes": ["timeout-or-duplicate"] }));
    expect(await verifyCaptcha("scaduto", "1.2.3.4")).toBe(false);
  });

  it.each([undefined, null, "", "   ", 42, {}])("token mancante o non valido (%j): rifiutato senza chiamare il provider", async (token) => {
    expect(await verifyCaptcha(token, "1.2.3.4")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("token enorme: rifiutato senza chiamare il provider", async () => {
    expect(await verifyCaptcha("x".repeat(5000), "1.2.3.4")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("errore di rete: rifiutato (fallisce chiuso)", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    expect(await verifyCaptcha("tok", "1.2.3.4")).toBe(false);
  });

  it("risposta non 200 o non JSON: rifiutato", async () => {
    fetchMock.mockResolvedValueOnce(reply({ success: true }, { status: 500 }));
    expect(await verifyCaptcha("tok", "1.2.3.4")).toBe(false);
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    expect(await verifyCaptcha("tok", "1.2.3.4")).toBe(false);
  });

  it("success diverso da true (stringa, 1): rifiutato", async () => {
    fetchMock.mockResolvedValueOnce(reply({ success: "true" }));
    expect(await verifyCaptcha("tok", "1.2.3.4")).toBe(false);
    fetchMock.mockResolvedValueOnce(reply({ success: 1 }));
    expect(await verifyCaptcha("tok", "1.2.3.4")).toBe(false);
  });

  it("il provider non risponde: dopo 5 secondi la verifica fallisce", async () => {
    vi.useFakeTimers();
    let aborted = false;
    fetchMock.mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("abortito", "AbortError"));
          });
        }),
    );
    const result = verifyCaptcha("tok", "1.2.3.4");
    await vi.advanceTimersByTimeAsync(4999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(aborted).toBe(true);
    expect(await result).toBe(false);
  });

  it("la chiave segreta non compare nel log in caso di errore", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error(`boom ${SECRET}`));
    await verifyCaptcha("tok", "1.2.3.4");
    expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    spy.mockRestore();
  });
});
