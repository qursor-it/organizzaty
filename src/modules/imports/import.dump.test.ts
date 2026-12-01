import { describe, expect, it } from "vitest";
import { parseCopyStmt } from "./import.dump";

describe("parseCopyStmt", () => {
  it("legge tabella e colonne semplici", () => {
    expect(parseCopyStmt("COPY public.users (id, name) FROM stdin;\n")).toEqual({
      table: "users",
      columns: ["id", "name"],
    });
  });

  it("gestisce identificatori tra virgolette e raddoppio", () => {
    expect(parseCopyStmt('COPY public."QuotePdf" ("Id", "a""b", x) FROM stdin;')).toEqual({
      table: "QuotePdf",
      columns: ["Id", 'a"b', "x"],
    });
  });

  it.each([
    "COPY other.t (a) FROM stdin;",
    "COPY public.t FROM stdin;",
    "COPY public.t (a) FROM stdin; DROP TABLE x;",
    "COPY public.t (a) FROM stdin;\nDROP TABLE x;",
    "COPY public.t (a); DROP TABLE x; --) FROM stdin;",
    'COPY public."t (a) FROM stdin;',
    "COPY public.t (a,b) FROM stdin;",
    "COPY public.t (a) FROM PROGRAM 'x';",
    'COPY public.t ("") FROM stdin;',
    "",
  ])("rifiuta %j", (stmt) => {
    expect(() => parseCopyStmt(stmt)).toThrowError(/Dump non valido/);
  });
});
