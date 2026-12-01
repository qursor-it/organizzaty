// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RichContent } from "./rich-content";

/**
 * Verifica la sanitizzazione lato render (Fase 5 hardening, vedi commento
 * NOTA SICUREZZA in rich-content.tsx): questo componente è il catch-all
 * difensivo per contenuto HTML che potrebbe non essere mai passato dal
 * sanitizzatore del sidecar (scritture dirette via API, righe legacy).
 */

afterEach(() => cleanup());

describe("RichContent", () => {
  it("rimuove un tag <script>", () => {
    const { container } = render(<RichContent content='<p>ciao</p><script>alert("xss")</script>' />);
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText("ciao")).toBeTruthy();
  });

  it("un <img> è ammesso ma onerror viene rimosso", () => {
    const { container } = render(
      <RichContent content='<p>testo</p><img src=x onerror="alert(1)">' />,
    );
    expect(container.querySelector("img")).not.toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
  });

  it("rimuove un attributo onclick da un tag altrimenti ammesso", () => {
    const { container } = render(
      <RichContent content='<p onclick="alert(1)">cliccami</p>' />,
    );
    expect(container.innerHTML).not.toContain("onclick");
    expect(screen.getByText("cliccami")).toBeTruthy();
  });

  it("blocca uno schema href non ammesso (javascript:)", () => {
    const { container } = render(
      <RichContent content='<p><a href="javascript:alert(1)">link</a></p>' />,
    );
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).not.toBe("javascript:alert(1)");
  });

  it("mantiene i tag ammessi: strong, a[href], liste", () => {
    const { container } = render(
      <RichContent
        content='<p><strong>grassetto</strong> e <a href="https://example.com">link</a></p><ul><li>uno</li><li>due</li></ul>'
      />,
    );
    expect(container.querySelector("strong")).not.toBeNull();
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("https://example.com");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("renderizza ancora il markdown per contenuto non-HTML", () => {
    render(<RichContent content={"**grassetto** e testo normale"} />);
    expect(screen.getByText("grassetto")).toBeTruthy();
  });

  it("ritorna null per contenuto vuoto", () => {
    const { container } = render(<RichContent content={null} />);
    expect(container.innerHTML).toBe("");
  });

  describe("nodo mention (Fase 3)", () => {
    it("uno span mention con data-type/data-id/data-label sopravvive alla sanitizzazione", () => {
      const { container } = render(
        <RichContent
          content='<p>Ciao <span data-type="mention" data-id="u1" data-label="Mario Rossi">@Mario Rossi</span>!</p>'
        />,
      );
      const span = container.querySelector('span[data-type="mention"]');
      expect(span).not.toBeNull();
      expect(span?.getAttribute("data-id")).toBe("u1");
      expect(span?.getAttribute("data-label")).toBe("Mario Rossi");
      expect(span?.textContent).toBe("@Mario Rossi");
    });

    it("rimuove onclick/style da uno span mention altrimenti ammesso", () => {
      const { container } = render(
        <RichContent
          content='<span data-type="mention" data-id="u1" onclick="alert(1)" style="color:red">@Mario</span>'
        />,
      );
      const span = container.querySelector('span[data-type="mention"]');
      expect(span).not.toBeNull();
      expect(container.innerHTML).not.toContain("onclick");
      expect(container.innerHTML).not.toContain("style=");
      expect(span?.getAttribute("data-id")).toBe("u1");
    });

    it("neutralizza uno <script> annidato dentro uno span mention", () => {
      const { container } = render(
        <RichContent
          content='<span data-type="mention" data-id="u1"><script>alert(1)</script>@Mario</span>'
        />,
      );
      expect(container.querySelector("script")).toBeNull();
      expect(container.innerHTML).not.toContain("alert(1)");
      const span = container.querySelector('span[data-type="mention"]');
      expect(span?.getAttribute("data-id")).toBe("u1");
    });
  });
});
