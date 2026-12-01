import { afterEach, describe, expect, it } from "vitest";
import { renderInvitation, renderPasswordReset, renderExportReady, renderSubscriptionWarning, renderSecurityNotice, renderSupportAccess, appUrl } from "./templates";
import { escapeHtml, safeHeader } from "./templates/layout";

const dashes = new RegExp([8211, 8212].map((c) => String.fromCharCode(c)).join("|"));

describe("modelli", () => {
  it("l'invito scappa l'HTML dei nomi scelti dall'utente", () => {
    const r = renderInvitation({ inviterName: "<script>alert(1)</script>", organizationName: 'A" onload="x', inviteeName: "Mario", url: "https://app.example/invito/t", expiresInDays: 7 });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
    expect(r.html).not.toContain('onload="x');
    expect(r.html).toContain("&quot; onload=&quot;x");
  });
  it("l'oggetto non ha a capo e il nome non apre un'altra intestazione", () => {
    const r = renderInvitation({ inviterName: "A\r\nBcc: x@y.it", organizationName: "B\nC", inviteeName: "M", url: "https://x/i/t", expiresInDays: 7 });
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(r.subject).toBe("A Bcc: x@y.it ti ha invitato su Organizzaty");
  });
  it("l'invito dice chi invita, l'azienda, la scadenza, il link in HTML e in testo", () => {
    const r = renderInvitation({ inviterName: "Anna", organizationName: "Acme", inviteeName: "Mario", url: "https://app.example/invito/t", expiresInDays: 7 });
    expect(r.text).toContain("Anna ti ha invitato a entrare in Acme su Organizzaty");
    expect(r.text).toContain("7 giorni");
    expect(r.text).toContain("https://app.example/invito/t");
    expect(r.html).toContain('href="https://app.example/invito/t"');
    // bottone e URL in chiaro: il link compare almeno due volte
    expect(r.html.split("https://app.example/invito/t").length).toBeGreaterThan(2);
    expect(r.text).toContain("Se non te lo aspettavi, ignora questa email");
  });
  it("il recupero porta lo stesso link e la scadenza e non nomina l'azienda", () => {
    const r = renderPasswordReset({ name: "Mario", url: "https://app.example/reimposta-password/abc", expiresInMinutes: 60 });
    expect(r.text).toContain("https://app.example/reimposta-password/abc");
    expect(r.html).toContain("https://app.example/reimposta-password/abc");
    expect(r.text).toMatch(/un'ora/);
    expect(r.text).not.toMatch(/azienda/i);
    expect(renderPasswordReset({ name: "M", url: "https://x", expiresInMinutes: 30 }).text).toContain("30 minuti");
  });
  it("l'archivio pronto e quello fallito dicono solo l'esito", () => {
    const ok = renderExportReady({ name: "Mario", outcome: "ready", url: "https://x/dashboard/impostazioni#esportazione" });
    const ko = renderExportReady({ name: "Mario", outcome: "failed", url: "https://x/dashboard/impostazioni#esportazione" });
    for (const r of [ok, ko]) {
      expect(r.text + r.html).not.toMatch(/preventiv|fattur|client|€/i);
      expect(r.html).toContain("https://x/dashboard/impostazioni#esportazione");
    }
    expect(ok.subject).toContain("pronto");
    expect(ko.subject).toContain("non è riuscito");
  });
  it("gli avvisi dicono giorni e nome dell'azienda, prova e cancellazione si distinguono", () => {
    const t = renderSubscriptionWarning({ name: "M", organizationName: "Acme", kind: "trial", daysLeft: 3, url: "https://x/d" });
    expect(t.subject).toBe("La prova di Acme finisce tra 3 giorni");
    const req = renderSubscriptionWarning({ name: "M", organizationName: "Acme", kind: "deletion", reason: "request", dateLabel: "30/10/2026", daysLeft: 3, url: "https://x/bloccato" });
    expect(req.text).toContain("30/10/2026");
    expect(req.text).toContain("https://x/bloccato");
    expect(req.text).not.toMatch(/piano/i);
    const d = renderSubscriptionWarning({ name: "M", organizationName: "Acme", kind: "deletion", daysLeft: 1, url: "https://x/d" });
    expect(d.subject).toBe("I dati di Acme verranno eliminati tra 1 giorno");
    expect(d.text).toContain("https://x/d");
  });
  it("il nome dell'azienda negli avvisi è scappato e senza a capo nell'oggetto", () => {
    const r = renderSubscriptionWarning({ name: "M", organizationName: "<b>X</b>\r\nBcc: a@b.it", kind: "trial", daysLeft: 7, url: "https://x/d" });
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(r.html).not.toContain("<b>X</b>");
    expect(r.html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });
  it("nessun em-dash né trattino medio in nessun testo", () => {
    const all = [
      renderInvitation({ inviterName: "A", organizationName: "B", inviteeName: "C", url: "https://x", expiresInDays: 7 }),
      renderPasswordReset({ name: "A", url: "https://x", expiresInMinutes: 60 }),
      renderExportReady({ name: "A", outcome: "ready", url: "https://x" }),
      renderExportReady({ name: "A", outcome: "failed", url: "https://x" }),
      renderSubscriptionWarning({ name: "A", organizationName: "B", kind: "trial", daysLeft: 7, url: "https://x" }),
      renderSubscriptionWarning({ name: "A", organizationName: "B", kind: "deletion", daysLeft: 1, url: "https://x" }),
      renderSecurityNotice({ name: "A", kind: "totp_enabled", when: new Date(0) }),
      renderSecurityNotice({ name: "A", kind: "recovery_regenerated", when: new Date(0) }),
      renderSecurityNotice({ name: "A", kind: "password_changed", when: new Date(0) }),
    ].map((r) => r.subject + r.text + r.html).join("");
    expect(all).not.toMatch(dashes);
  });
  it("nessuna risorsa esterna nell'HTML e mai 'guscio'", () => {
    const r = renderPasswordReset({ name: "A", url: "https://x/y", expiresInMinutes: 60 });
    expect(r.html).not.toMatch(/<img|<script|<link|src=|url\(/i);
    expect(r.html + r.text).toContain("Organizzaty");
    expect(r.html + r.text).not.toMatch(/guscio/i);
  });
});

describe("avviso di sicurezza", () => {
  it("dice cosa e' successo e quando, senza pulsante ne' link, e scappa il nome", () => {
    const r = renderSecurityNotice({ name: "<b>Anna</b>", kind: "password_changed", when: new Date("2026-10-12T08:30:00Z") });
    expect(r.subject).toContain("password");
    expect(r.text).toContain("12 ottobre 2026");
    expect(r.text).toContain("10:30");
    expect(r.text).toContain("Se non sei stato tu");
    expect(r.html).not.toContain("<b>");
    expect(r.html).not.toMatch(/<a |href=/);
    expect(r.html + r.text).not.toMatch(/guscio/i);
  });
  it("gli avvisi del TOTP non contengono altro che azione e data", () => {
    for (const kind of ["totp_enabled", "recovery_regenerated"] as const) {
      const r = renderSecurityNotice({ name: "Anna", kind, when: new Date(0) });
      expect(r.text).not.toMatch(/https?:|[0-9]{6}/);
    }
  });
  it("disattivato e azzerato: oggetto, azione, nessun link ne' codice, niente trattini lunghi", () => {
    const off = renderSecurityNotice({ name: "Anna", kind: "totp_disabled", when: new Date("2026-10-14T08:30:00Z") });
    expect(off.subject).toBe("Codice a due passaggi disattivato su Organizzaty");
    expect(off.text).toContain("14 ottobre 2026");
    expect(off.text).toContain("è stato disattivato");
    const reset = renderSecurityNotice({ name: "Anna", kind: "totp_reset", when: new Date("2026-10-14T08:30:00Z") });
    expect(reset.subject).toBe("Codice a due passaggi azzerato su Organizzaty");
    expect(reset.text).toContain("è stato azzerato dal supporto di Organizzaty");
    for (const r of [off, reset]) {
      expect(r.text).not.toMatch(/https?:|[0-9]{6}/);
      expect(r.html).not.toMatch(/<a |href=/);
      expect(r.subject + r.text + r.html).not.toMatch(dashes);
    }
    expect(off.text).toContain("Se non sei stato tu");
    expect(reset.text).toContain("Se non lo avevi chiesto");
  });
});

describe("helper", () => {
  it("escapeHtml scappa i cinque caratteri", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
  it("safeHeader toglie a capo e caratteri di controllo", () => {
    const raw = ["a", String.fromCharCode(13, 10), "b", String.fromCharCode(0), "c", String.fromCharCode(8232), "d"].join("");
    expect(safeHeader(raw)).toBe("a b c d");
    expect(safeHeader("  x  ")).toBe("x");
  });
  describe("appUrl", () => {
    const old = process.env.APP_URL;
    afterEach(() => {
      if (old === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = old;
    });
    it("costruisce da APP_URL senza doppie barre", () => {
      process.env.APP_URL = "https://app.example/";
      expect(appUrl("/invito/t")).toBe("https://app.example/invito/t");
      expect(appUrl("invito/t")).toBe("https://app.example/invito/t");
    });
    it("è null se APP_URL manca o è vuota", () => {
      delete process.env.APP_URL;
      expect(appUrl("/x")).toBeNull();
      process.env.APP_URL = "  ";
      expect(appUrl("/x")).toBeNull();
    });
  });
  it("l'avviso del supporto e' a testo fisso, senza link e senza trattini lunghi", () => {
    const expiresAt = new Date("2026-10-16T10:30:00Z");
    for (const kind of ["granted", "revoked", "entered"] as const) {
      const r = renderSupportAccess({ name: "Anna", organizationName: "<b>Acme</b>", kind, byName: "Luca", expiresAt, reason: "Ticket 42" });
      expect(r.text).not.toMatch(/https?:\/\//);
      expect(r.html).not.toContain("href=");
      expect(r.html).not.toContain("<b>Acme</b>");
      expect(r.text).toContain("Luca");
      expect(r.subject + r.text + r.html).not.toMatch(dashes);
    }
    expect(renderSupportAccess({ name: "A", organizationName: "Acme", kind: "granted", byName: "L", expiresAt }).text).toContain("16 ottobre 2026");
  });
});
