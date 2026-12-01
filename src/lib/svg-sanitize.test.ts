import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./svg-sanitize";

const svg = (body: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`);

describe("sanitizeSvg", () => {
  it("rimuove script, handler, foreignObject e URI javascript: tenendo il disegno", () => {
    const out = sanitizeSvg(
      svg(
        '<style>.a{fill:red}</style><script>alert(1)</script>' +
          '<rect class="a" onload="x()" width="10" height="10"/>' +
          '<foreignObject><div>hi</div></foreignObject>' +
          '<a href="javascript:alert(1)"><text>t</text></a>',
      ),
    )!.toString();

    expect(out).not.toMatch(/script|onload|foreignObject|javascript:/i);
    expect(out).toContain('viewBox="0 0 10 10"');
    expect(out).toContain('width="10"');
    expect(out).toContain(".a{fill:red}");
  });

  it("accetta prologo XML, BOM, commenti e DOCTYPE prima della radice", () => {
    const out = sanitizeSvg(
      Buffer.from(
        '﻿<?xml version="1.0"?>\n<!-- Illustrator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>',
      ),
    );
    expect(out?.toString()).toMatch(/^<svg/);
  });

  it.each([
    ["HTML", "<html><body><script>alert(1)</script></body></html>"],
    ["testo", "ciao"],
    ["binario", "\x89PNG\r\n\x1a\n"],
  ])("rifiuta contenuto non SVG: %s", (_caso, content) => {
    expect(sanitizeSvg(Buffer.from(content))).toBeNull();
  });
});
