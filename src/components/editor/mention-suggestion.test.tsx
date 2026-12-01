// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MentionNodeAttrs } from "@tiptap/extension-mention";
import {
  SuggestionPluginKey,
  type SuggestionKeyDownProps,
  type SuggestionProps,
} from "@tiptap/suggestion";
import {
  fetchUserOptions,
  filterUserOptions,
  mentionSuggestion,
  MentionSuggestionList,
  nextMentionIndex,
  type MentionUserOption,
} from "./mention-suggestion";

/**
 * Strategia di test per la suggestion @mention (vedi report Fase 3): invece
 * di simulare la digitazione "@" dentro un editor Tiptap in jsdom (fragile,
 * il plugin `@tiptap/suggestion` guida l'apertura/chiusura da eventi
 * ProseMirror poco supportati da jsdom), testiamo la factory in isolamento
 * — filtro, wrap-around tastiera, rendering/selezione della lista con props
 * fittizie — che è dove vive davvero la logica di questo modulo. La
 * produzione dell'HTML mention da parte dell'estensione Tiptap è coperta a
 * parte in comment-editor.test.ts via generateHTML (deterministico).
 */

// Stub jsdom: il popup porta in vista la voce selezionata (scrollIntoView).
Element.prototype.scrollIntoView ??= () => {};

afterEach(() => cleanup());

describe("filterUserOptions", () => {
  const users: MentionUserOption[] = [
    { id: "u1", label: "Mario Rossi" },
    { id: "u2", label: "Anna Verdi" },
    { id: "u3", label: "Marco Bianchi" },
  ];

  it("query vuota → lista intera, ordine invariato", () => {
    expect(filterUserOptions(users, "")).toEqual(users);
    expect(filterUserOptions(users, "   ")).toEqual(users);
  });

  it("match a inizio parola (query = inizio del cognome)", () => {
    const result = filterUserOptions(users, "ros");
    expect(result.map((u) => u.id)).toEqual(["u1"]);
  });

  it("match substring ovunque nel nome (non a inizio parola)", () => {
    // "arco" è dentro "Marco" (a metà parola) e dentro "Bianchi"? no — solo Marco.
    const result = filterUserOptions(users, "arco");
    expect(result.map((u) => u.id)).toEqual(["u3"]);
  });

  it("i match a inizio parola vengono prima dei match per sottostringa", () => {
    // "an" è inizio parola in "Anna" e sottostringa a metà in "Marco Bianchi" (bi-AN-chi).
    const result = filterUserOptions(users, "an");
    expect(result.map((u) => u.id)).toEqual(["u2", "u3"]);
  });

  it("accent-insensitive (Màrio ~ mario)", () => {
    const accented: MentionUserOption[] = [{ id: "u9", label: "Màrio Ròssi" }];
    expect(filterUserOptions(accented, "mario")).toEqual(accented);
    expect(filterUserOptions(accented, "MARIO")).toEqual(accented);
  });

  it("nessun match → array vuoto", () => {
    expect(filterUserOptions(users, "zzz")).toEqual([]);
  });
});

describe("nextMentionIndex", () => {
  it("avanza di uno in avanti", () => {
    expect(nextMentionIndex(0, 3, 1)).toBe(1);
    expect(nextMentionIndex(1, 3, 1)).toBe(2);
  });

  it("wrap-around in avanti dall'ultimo al primo", () => {
    expect(nextMentionIndex(2, 3, 1)).toBe(0);
  });

  it("wrap-around all'indietro dal primo all'ultimo", () => {
    expect(nextMentionIndex(0, 3, -1)).toBe(2);
  });

  it("lista vuota → sempre 0, non lancia", () => {
    expect(nextMentionIndex(0, 0, 1)).toBe(0);
    expect(nextMentionIndex(5, 0, -1)).toBe(0);
  });
});

describe("MentionSuggestionList", () => {
  const items: MentionUserOption[] = [
    { id: "u1", label: "Mario Rossi" },
    { id: "u2", label: "Anna Verdi" },
  ];

  it("renderizza un'opzione per utente, con le iniziali", () => {
    render(
      <MentionSuggestionList items={items} selectedIndex={0} onSelect={() => {}} style={{}} />,
    );
    expect(screen.getByText("Mario Rossi")).toBeTruthy();
    expect(screen.getByText("Anna Verdi")).toBeTruthy();
    expect(screen.getByText("MR")).toBeTruthy();
    expect(screen.getByText("AV")).toBeTruthy();
  });

  it("evidenzia l'item all'indice selezionato (aria-selected)", () => {
    render(
      <MentionSuggestionList items={items} selectedIndex={1} onSelect={() => {}} style={{}} />,
    );
    const options = screen.getAllByRole("option");
    expect(options[0].getAttribute("aria-selected")).toBe("false");
    expect(options[1].getAttribute("aria-selected")).toBe("true");
  });

  it("mousedown su un'opzione chiama onSelect con quell'utente", () => {
    const onSelect = vi.fn();
    render(
      <MentionSuggestionList items={items} selectedIndex={0} onSelect={onSelect} style={{}} />,
    );
    fireEvent.mouseDown(screen.getByText("Anna Verdi"));
    expect(onSelect).toHaveBeenCalledWith({ id: "u2", label: "Anna Verdi" });
  });

  it("lista vuota → messaggio 'nessun utente trovato', nessuna opzione", () => {
    render(<MentionSuggestionList items={[]} selectedIndex={0} onSelect={() => {}} style={{}} />);
    expect(screen.getByText("Nessun utente trovato")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});

describe("mentionSuggestion — ciclo di vita render() con SuggestionProps fittizie", () => {
  /**
   * Doppio minimale di un EditorView di ProseMirror: espone solo ciò che
   * `exitSuggestion` (src/components/editor/mention-suggestion.tsx, ramo
   * Escape di onKeyDown) tocca davvero — `state.tr.setMeta(...)` (chainable,
   * come la vera Transaction) e `dispatch(tr)`. Cast a `unknown` poi al tipo
   * atteso: niente import di `@tiptap/pm` (rimosso apposta, vedi fix di
   * questa review) solo per un tipo usato esclusivamente nei test.
   */
  function fakeView() {
    const tr = { setMeta: vi.fn() };
    tr.setMeta.mockReturnValue(tr);
    const dispatch = vi.fn();
    const view = { state: { tr }, dispatch };
    return { view, tr, dispatch };
  }

  function fakeSuggestionProps(
    command: (item: MentionNodeAttrs) => void,
    items: MentionUserOption[] = [{ id: "u1", label: "Mario Rossi" }],
  ): SuggestionProps<MentionUserOption, MentionNodeAttrs> {
    return {
      items,
      command,
      clientRect: () => new DOMRect(0, 0, 10, 10),
    } as unknown as SuggestionProps<MentionUserOption, MentionNodeAttrs>;
  }

  it("Escape ritorna true e dispatcha l'exit su SuggestionPluginKey (la stessa key impostata dalla factory)", () => {
    const command = vi.fn();
    const handlers = mentionSuggestion(async () => []).render!();
    handlers.onStart!(fakeSuggestionProps(command));

    const { view, tr, dispatch } = fakeView();
    const escapeProps = {
      view,
      event: { key: "Escape" } as KeyboardEvent,
      range: { from: 0, to: 1 },
    } as unknown as SuggestionKeyDownProps;

    const handled = handlers.onKeyDown!(escapeProps);

    expect(handled).toBe(true);
    // Prova diretta che la key usata è quella esportata dalla libreria
    // (SuggestionPluginKey), non una PluginKey costruita a mano: è esattamente
    // il path che il fix di questa review ha cambiato (niente più @tiptap/pm).
    expect(tr.setMeta).toHaveBeenCalledWith(SuggestionPluginKey, { exit: true });
    expect(dispatch).toHaveBeenCalledWith(tr);
  });

  it("un Invio dopo l'Escape NON chiama più command (stato locale azzerato, niente mention stantia)", () => {
    const command = vi.fn();
    const handlers = mentionSuggestion(async () => []).render!();
    handlers.onStart!(fakeSuggestionProps(command));

    const { view } = fakeView();
    handlers.onKeyDown!({
      view,
      event: { key: "Escape" } as KeyboardEvent,
      range: { from: 0, to: 1 },
    } as unknown as SuggestionKeyDownProps);

    const enterHandled = handlers.onKeyDown!({
      view,
      event: { key: "Enter" } as KeyboardEvent,
      range: { from: 0, to: 1 },
    } as unknown as SuggestionKeyDownProps);

    expect(enterHandled).toBe(true);
    expect(command).not.toHaveBeenCalled();
  });

  it("senza Escape, Invio seleziona regolarmente l'item corrente (controllo che il test sopra non sia un falso positivo)", () => {
    const command = vi.fn();
    const handlers = mentionSuggestion(async () => []).render!();
    handlers.onStart!(fakeSuggestionProps(command));

    const { view } = fakeView();
    handlers.onKeyDown!({
      view,
      event: { key: "Enter" } as KeyboardEvent,
      range: { from: 0, to: 1 },
    } as unknown as SuggestionKeyDownProps);

    expect(command).toHaveBeenCalledWith({ id: "u1", label: "Mario Rossi" });
  });
});

describe("fetchUserOptions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ritorna data dalla risposta JSON quando la fetch va a buon fine", async () => {
    const data: MentionUserOption[] = [{ id: "u1", label: "Mario" }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data }) }),
    );
    await expect(fetchUserOptions()).resolves.toEqual(data);
    expect(fetch).toHaveBeenCalledWith("/api/v1/users/options");
  });

  it("risposta non ok → array vuoto, non lancia", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    await expect(fetchUserOptions()).resolves.toEqual([]);
  });

  it("fetch che lancia → array vuoto, non lancia (best-effort)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(fetchUserOptions()).resolves.toEqual([]);
  });
});
