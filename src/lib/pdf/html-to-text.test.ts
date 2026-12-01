import { describe, expect, it } from "vitest";
import { htmlToPlainText } from "./html-to-text";

describe("htmlToPlainText", () => {
  it("rimuove i tag mantenendo il testo", () => {
    expect(htmlToPlainText("<div>Ciao <b>mondo</b></div>")).toBe("Ciao mondo");
  });

  it("converte </p> in a capo tra paragrafi", () => {
    expect(htmlToPlainText("<p>Riga uno</p><p>Riga due</p>")).toBe(
      "Riga uno\nRiga due",
    );
  });

  it("converte <br> in a capo", () => {
    expect(htmlToPlainText("Riga uno<br>Riga due")).toBe("Riga uno\nRiga due");
  });

  it("converte </li> e </h1>-</h6> in a capo", () => {
    expect(htmlToPlainText("<h2>Titolo</h2><ul><li>Uno</li><li>Due</li></ul>")).toBe(
      "Titolo\nUno\nDue",
    );
  });

  it("decodifica le entity HTML", () => {
    expect(htmlToPlainText("<p>Tizio &amp; Caio</p>")).toBe("Tizio & Caio");
    expect(htmlToPlainText("<p>Prezzo:&nbsp;10&euro;</p>")).toBe("Prezzo: 10€");
  });

  it("lascia invariato il plain text senza tag", () => {
    expect(htmlToPlainText("Solo testo semplice, nessun tag.")).toBe(
      "Solo testo semplice, nessun tag.",
    );
  });

  it("collassa righe vuote in eccesso", () => {
    expect(htmlToPlainText("<p>Uno</p><p></p><p></p><p>Due</p>")).toBe(
      "Uno\n\nDue",
    );
  });

  it("gestisce input vuoto/nullo", () => {
    expect(htmlToPlainText("")).toBe("");
    expect(htmlToPlainText(null)).toBe("");
    expect(htmlToPlainText(undefined)).toBe("");
  });
});
