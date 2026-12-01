import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("./mailer.service", () => ({ sendMail: send }));

import { enqueueMail, flushMailQueue } from "./mail-queue";

const msg = (to: string) => ({ kind: "subscription_warning" as const, to, subject: "s", text: "t", html: "h" });

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("enqueueMail", () => {
  it("non aspetta l'invio: ritorna subito, l'invio avviene dopo", async () => {
    let release!: () => void;
    send.mockReturnValueOnce(new Promise((r) => (release = () => r({ status: "sent", messageId: "1" }))));
    enqueueMail(msg("a@test.local"));
    // Torna subito anche se l'invio e' ancora in corso (non ha ancora risposto).
    const flushed = flushMailQueue();
    await new Promise((r) => setTimeout(r, 5));
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await flushed;
  });

  it("invia uno alla volta, in ordine", async () => {
    const order: string[] = [];
    send.mockImplementation(async (m: { to: string }) => {
      order.push(`inizio ${m.to}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`fine ${m.to}`);
      return { status: "sent", messageId: "x" };
    });
    enqueueMail(msg("a"));
    enqueueMail(msg("b"));
    await flushMailQueue();
    expect(order).toEqual(["inizio a", "fine a", "inizio b", "fine b"]);
  });

  it("dopo un invio scaduto salta quelli ancora in coda e poi riparte", async () => {
    send.mockResolvedValueOnce({ status: "failed", reason: "ETIMEDOUT" });
    enqueueMail(msg("a"));
    enqueueMail(msg("b"));
    enqueueMail(msg("c"));
    await flushMailQueue();
    expect(send).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledTimes(2);

    // Coda svuotata: il prossimo giro prova di nuovo.
    send.mockResolvedValueOnce({ status: "sent", messageId: "1" });
    enqueueMail(msg("d"));
    await flushMailQueue();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("un errore diverso dal timeout non ferma gli altri", async () => {
    send.mockResolvedValueOnce({ status: "failed", reason: "EAUTH" }).mockResolvedValueOnce({ status: "sent", messageId: "1" });
    enqueueMail(msg("a"));
    enqueueMail(msg("b"));
    await flushMailQueue();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("se sendMail lancia comunque, la coda continua", async () => {
    send.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ status: "sent", messageId: "1" });
    enqueueMail(msg("a"));
    enqueueMail(msg("b"));
    await flushMailQueue();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
