import { describe, expect, it } from "vitest";
import { renderAccountErasure, renderDeletion } from "./index";

const dashes = new RegExp([8211, 8212].map((c) => String.fromCharCode(c)).join("|"));
const URL = "https://app.example.it/bloccato";
const base = { name: "Anna", organizationName: "Acme" };
const when = new Date("2026-11-20T10:00:00Z");

describe("modelli della cancellazione", () => {
  it("richiesta all'owner: data, annulla, esporta", () => {
    const r = renderDeletion({ ...base, kind: "requested", audience: "owner", scheduledFor: when, url: URL });
    expect(r.text).toContain("20 novembre 2026");
    expect(r.text).toContain("Annulla la cancellazione");
    expect(r.text).toContain("Esporta i dati");
    expect(r.html).toContain(`href="${URL}"`);
  });

  it("avviso al membro: data e dati personali, senza annullo", () => {
    const r = renderDeletion({ ...base, kind: "requested", audience: "member", scheduledFor: when, url: URL });
    expect(r.text).toContain("20 novembre 2026");
    expect(r.text).toContain("dati personali");
    expect(r.text).toContain("lasciare l'azienda");
    expect(r.text).not.toContain("Annulla la cancellazione");
  });

  it("la nota sulla password vale solo per le richieste dell'owner", () => {
    const own = renderDeletion({ ...base, kind: "requested", audience: "owner", origin: "owner", scheduledFor: when, url: URL });
    const plat = renderDeletion({ ...base, kind: "requested", audience: "owner", origin: "platform", scheduledFor: when, url: URL });
    expect(own.text).toContain("cambia la password");
    expect(plat.text).not.toContain("cambia la password");
    expect(plat.text).toContain("assistenza");
    expect(plat.text).toContain("contatta l'assistenza");
    expect(plat.text).not.toContain("rispondi a questa email");
  });

  it("senza data (esecuzione spenta) non cita date", () => {
    const r = renderDeletion({ ...base, kind: "requested", audience: "owner", scheduledFor: null, url: URL });
    expect(r.text).not.toMatch(/\b20\d\d\b/);
    expect(r.text).toContain("da confermare");
  });

  it("annullo, inizio e fine", () => {
    expect(renderDeletion({ ...base, kind: "cancelled", url: URL }).text).toContain("annullata");
    expect(renderDeletion({ ...base, kind: "started" }).text).toContain("non si può più annullare");
    expect(renderDeletion({ ...base, kind: "finished" }).text).toContain("cancellati");
  });

  it("scappa nome e azienda, oggetto su una riga, niente trattini lunghi", () => {
    const r = renderDeletion({ name: "<b>x</b>", organizationName: "A\r\nBcc: a@b.it", kind: "started" });
    expect(r.html).not.toContain("<b>x</b>");
    expect(r.subject).not.toMatch(/[\r\n]/);
    for (const t of [r.subject, r.text, r.html]) expect(t).not.toMatch(dashes);
  });
});

describe("modelli della cancellazione dell'account", () => {
  it("link, azienda ancora presente e account cancellato", () => {
    const link = renderAccountErasure({ name: "Anna", kind: "link", url: "https://app.example.it/cancella-account/t", expiresInMinutes: 60 });
    expect(link.text).toContain("Cancella il mio account");
    expect(link.html).toContain('href="https://app.example.it/cancella-account/t"');
    const leave = renderAccountErasure({ name: "Anna", kind: "leave_company", url: "https://app.example.it/dashboard/profilo#lascia-azienda" });
    expect(leave.text).toContain("Lascia l'azienda");
    expect(leave.html).toContain("lascia-azienda");
    const erased = renderAccountErasure({ name: "Anna\r\nBcc: x@y.it", kind: "erased" });
    expect(erased.text).toContain("cancellato");
    expect(erased.subject).not.toMatch(/[\r\n]/);
    for (const r of [link, leave, erased]) expect(dashes.test(r.text + r.html)).toBe(false);
  });
});
