import { describe, expect, it } from "vitest";
import { renderRegistrationConfirm, renderRegistrationExistingAccount, renderRegistrationPendingInvite } from "./index";

const dashes = new RegExp([8211, 8212].map((c) => String.fromCharCode(c)).join("|"));
const URL_CONFIRM = "https://app.example.it/registrati/conferma/tok-123";

describe("modelli della registrazione", () => {
  it("la conferma porta il link in testo e HTML e dice che vale 24 ore", () => {
    const r = renderRegistrationConfirm({ name: "Mario", organizationName: "Acme", url: URL_CONFIRM, expiresInMinutes: 24 * 60 });
    expect(r.text).toContain(URL_CONFIRM);
    expect(r.html).toContain(`href="${URL_CONFIRM}"`);
    expect(r.text).toContain("24 ore");
    expect(r.text).toContain("Acme");
    expect(r.text).toContain("Se non sei stato tu, ignora questa email");
  });

  it("la conferma scappa l'HTML di nome e azienda e tiene l'oggetto su una riga", () => {
    const r = renderRegistrationConfirm({
      name: "<script>alert(1)</script>",
      organizationName: 'A" onload="x\r\nBcc: a@b.it',
      url: URL_CONFIRM,
      expiresInMinutes: 1440,
    });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
    expect(r.html).not.toContain('onload="x');
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(r.text).not.toMatch(/Bcc: a@b\.it\r?\n/);
  });

  it("'hai gia' un account' ha i link per accedere e recuperare la password e nessun token", () => {
    const r = renderRegistrationExistingAccount({ loginUrl: "https://app.example.it/login", resetUrl: "https://app.example.it/password-dimenticata" });
    expect(r.text).toContain("https://app.example.it/login");
    expect(r.text).toContain("https://app.example.it/password-dimenticata");
    expect(r.html).toContain('href="https://app.example.it/login"');
    expect(r.html).toContain('href="https://app.example.it/password-dimenticata"');
    expect(r.text).not.toContain("conferma");
    expect(r.html).not.toContain("/registrati/");
  });

  it("'invito in sospeso' non ha nessun link", () => {
    const r = renderRegistrationPendingInvite();
    expect(r.text).not.toMatch(/https?:\/\//);
    expect(r.html).not.toContain("href=");
    expect(r.text).toContain("invito");
  });

  it("nessun trattino lungo o medio nei testi", () => {
    const all = [
      renderRegistrationConfirm({ name: "M", organizationName: "A", url: URL_CONFIRM, expiresInMinutes: 1440 }),
      renderRegistrationExistingAccount({ loginUrl: "https://x/login", resetUrl: "https://x/r" }),
      renderRegistrationPendingInvite(),
    ];
    for (const r of all) expect(r.subject + r.text + r.html).not.toMatch(dashes);
  });
});
