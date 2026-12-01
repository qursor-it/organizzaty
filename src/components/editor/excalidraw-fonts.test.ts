import { describe, expect, it } from "vitest";
import { sameOriginFontSources } from "./excalidraw-fonts";

const ORIGIN = "http://127.0.0.1:4380";
const LOCAL = "url(http://127.0.0.1:4380/fonts/Excalifont/Excalifont-Regular.woff2) format('woff2')";
const CDN =
  "url(https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/Excalifont/Excalifont-Regular.woff2) format('woff2')";

describe("sameOriginFontSources", () => {
  it.each([
    ["le due sorgenti di Excalidraw: resta quella dell'app", `${LOCAL}, ${CDN}`, LOCAL],
    ["URL relativo e tra virgolette: è di questa origine", `url("/fonts/a.woff2"), ${CDN}`, 'url("/fonts/a.woff2")'],
    ["local() non è un URL: resta", `local(Arial), ${CDN}`, "local(Arial)"],
    ["nessuna sorgente dell'app: invariato", CDN, CDN],
  ])("%s", (_label, source, expected) => {
    expect(sameOriginFontSources(source, ORIGIN)).toBe(expected);
  });
});
