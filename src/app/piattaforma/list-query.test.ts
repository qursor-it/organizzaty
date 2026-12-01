import { describe, expect, it } from "vitest";
import { listHref, parseListQuery, parsePage } from "./list-query";

describe("parametri dell'elenco", () => {
  it("scarta i valori fuori elenco", () => {
    expect(parseListQuery({ stato: "boh", fascia: "", pagina: "-3", ordine: "x" })).toEqual({
      search: undefined,
      state: undefined,
      planKey: undefined,
      signupSource: undefined,
      order: "created",
      page: 1,
    });
  });

  it("l'origine: solo i due valori dell'elenco chiuso, il resto si ignora", () => {
    expect(parseListQuery({ origine: "registrazione" }).signupSource).toBe("self_registration");
    expect(parseListQuery({ origine: "pannello" }).signupSource).toBe("platform");
    expect(parseListQuery({ origine: "self_registration" }).signupSource).toBeUndefined();
    expect(parseListQuery({ origine: "'; drop table" }).signupSource).toBeUndefined();
    expect(parseListQuery({ origine: ["registrazione", "x"] }).signupSource).toBe("self_registration");
    expect(listHref(parseListQuery({ origine: "registrazione" }), 2)).toBe("/piattaforma?origine=registrazione&pagina=2");
  });

  it("legge ricerca, stato, fascia, ordine e pagina", () => {
    expect(parseListQuery({ q: "  50% _ ", stato: "locked", fascia: "team", ordine: "accesso", pagina: "3" })).toEqual({
      search: "50% _",
      state: "locked",
      planKey: "team",
      signupSource: undefined,
      order: "lastLogin",
      page: 3,
    });
  });

  it("prende il primo valore se il parametro e' ripetuto e limita la ricerca", () => {
    expect(parseListQuery({ q: ["a", "b"] }).search).toBe("a");
    expect(parseListQuery({ q: "x".repeat(500) }).search).toHaveLength(100);
  });

  it("la pagina e' un intero da 1", () => {
    expect(parsePage("2.5")).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("7")).toBe(7);
  });

  it("l'indirizzo porta i filtri e omette la pagina 1", () => {
    const q = parseListQuery({ q: "a b", stato: "trial" });
    expect(listHref(q, 1)).toBe("/piattaforma?q=a+b&stato=trial");
    expect(listHref(q, 2)).toBe("/piattaforma?q=a+b&stato=trial&pagina=2");
    expect(listHref(parseListQuery({}), 1)).toBe("/piattaforma");
  });
});
