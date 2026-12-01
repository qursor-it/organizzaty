"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { Plus } from "lucide-react";
import type * as Y from "yjs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEditingAwareness } from "@/components/editor/collab-session";
import {
  applyCellWrites,
  deleteCols,
  deleteRows,
  insertCols,
  insertRows,
  patchCellStyles,
  setColWidth,
  sheetFromDoc,
  sheetUndoManager,
  type CellWrite,
} from "@/lib/collab/sheet";
import {
  SHEET_DEFAULT_COL_WIDTH,
  SHEET_MAX_COLS,
  SHEET_MAX_ROWS,
  cellKey,
  clampColWidth,
  columnLabel,
  type SheetStyle,
} from "@/lib/sheet/sheet-model";
import { formatValue, isSheetError, type SheetValue } from "@/lib/sheet/sheet-values";
import { cn } from "@/lib/utils";
import { formulaReferences } from "@/lib/sheet/sheet-formula";
import {
  acceptsReference,
  activeFunctionHint,
  clampPos,
  commitInput,
  copyBounds,
  editableInput,
  inBounds,
  keysInBounds,
  pasteSize,
  planPaste,
  selectionBounds,
  type CellPos,
  type Selection,
  type SheetClip,
} from "./sheet-ops";
import { SheetStructureItems, SheetToolbar, type SheetStructureActions } from "./sheet-toolbar";
import { useSheetDoc } from "./use-sheet-doc";

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 28;
const ROW_HEADER_WIDTH = 46;
const OVERSCAN_ROWS = 8;
/** Righe aggiunte dal pulsante in fondo al foglio. */
const ADD_ROWS_STEP = 10;
/** Testo scuro sopra gli sfondi chiari della palette (anche in tema scuro). */
const TEXT_ON_FILL = "#111827";
/** Colori dei riferimenti evidenziati mentre si scrive una formula, nell'ordine in cui compaiono. */
const REFERENCE_COLORS = ["#2563eb", "#dc2626", "#7c3aed", "#16a34a", "#ea580c", "#db2777", "#0d9488"];

/** Cella dentro un riferimento della formula in scrittura: colore e lati del bordo dell'area. */
interface ReferenceMark {
  color: string;
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

/** Cella in modifica: per id, così una riga inserita da un altro non la sposta. */
interface Editing {
  rowId: string;
  colId: string;
  text: string;
  initial: string;
  /** Dove si sta scrivendo: nella cella o nella barra della formula. */
  source: "cell" | "bar";
}

interface RemoteCursor {
  name: string;
  color: string;
}

interface Menu {
  x: number;
  y: number;
  only?: "rows" | "cols";
}

function cellRef(pos: CellPos): string {
  return `${columnLabel(pos.col)}${pos.row + 1}`;
}

/**
 * Editor del foglio (BOARD-46): lavora sempre su un Y.Doc — quello del
 * sidecar in collaborazione, uno locale in sola lettura. Griglia con righe
 * virtualizzate (altezza fissa), selezione, modifica in cella o nella barra
 * della formula, copia/incolla compatibile con Excel, righe e colonne,
 * formattazione, annulla/ripeti e cursori degli altri utenti.
 */
export function SheetEditor({
  ydoc,
  editable,
  provider,
}: {
  ydoc: Y.Doc;
  editable: boolean;
  provider?: HocuspocusProvider | null;
}) {
  const { sheet, values } = useSheetDoc(ydoc);
  const rowCount = sheet.rows.length;
  const colCount = sheet.cols.length;

  const scrollRef = useRef<HTMLDivElement>(null);
  const cellInputRef = useRef<HTMLInputElement>(null);
  const barInputRef = useRef<HTMLInputElement>(null);

  const [sel, setSel] = useState<Selection>({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } });
  const active = clampPos(sel.anchor, rowCount, colCount);
  const focus = clampPos(sel.focus, rowCount, colCount);
  const bounds = selectionBounds({ anchor: active, focus });
  const activeKey = cellKey(sheet.rows[active.row], sheet.cols[active.col]);

  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const awareness = useEditingAwareness(provider ?? null);

  // ── Annulla / ripeti ─────────────────────────────────────────────────────
  // Creato nell'effetto, non in un useMemo: il cleanup lo distrugge, e un
  // effetto rieseguito (StrictMode in sviluppo) resterebbe con uno spento.
  const [undoManager, setUndoManager] = useState<Y.UndoManager | null>(null);
  const [undoState, setUndoState] = useState({ canUndo: false, canRedo: false });
  useEffect(() => {
    const manager = sheetUndoManager(ydoc);
    const update = () =>
      setUndoState({ canUndo: manager.undoStack.length > 0, canRedo: manager.redoStack.length > 0 });
    manager.on("stack-item-added", update);
    manager.on("stack-item-popped", update);
    manager.on("stack-cleared", update);
    setUndoManager(manager);
    return () => {
      manager.destroy();
      setUndoManager(null);
      setUndoState({ canUndo: false, canRedo: false });
    };
  }, [ydoc]);

  // ── Cursori degli altri ──────────────────────────────────────────────────
  const [remote, setRemote] = useState<Map<string, RemoteCursor>>(new Map());
  useEffect(() => {
    const aw = provider?.awareness;
    if (!aw) return;
    const read = () => {
      const next = new Map<string, RemoteCursor>();
      aw.getStates().forEach((state, clientId) => {
        if (clientId === aw.clientID) return;
        const key = (state as { sheet?: { cell?: string } }).sheet?.cell;
        const user = (state as { user?: RemoteCursor }).user;
        if (key && user) next.set(key, user);
      });
      setRemote(next);
    };
    read();
    aw.on("change", read);
    return () => aw.off("change", read);
  }, [provider]);
  useEffect(() => {
    provider?.setAwarenessField("sheet", { cell: activeKey });
  }, [provider, activeKey]);

  // ── Scorrimento e righe visibili ─────────────────────────────────────────
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewport({ top: el.scrollTop, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const scrollFrame = useRef<number | null>(null);
  function onScroll() {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const el = scrollRef.current;
      if (el) setViewport({ top: el.scrollTop, height: el.clientHeight });
    });
  }
  const firstRow = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN_ROWS);
  const lastRow = Math.min(rowCount - 1, Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN_ROWS);

  // ── Larghezze (con anteprima durante il trascinamento) ──────────────────
  const [resizing, setResizing] = useState<{ colId: string; width: number } | null>(null);
  const widthOf = useCallback(
    (colId: string) =>
      resizing?.colId === colId ? resizing.width : (sheet.colWidths[colId] ?? SHEET_DEFAULT_COL_WIDTH),
    [resizing, sheet.colWidths],
  );
  const colLefts = useMemo(() => {
    const lefts: number[] = [];
    let x = ROW_HEADER_WIDTH;
    for (const id of sheet.cols) {
      lefts.push(x);
      x += widthOf(id);
    }
    return { lefts, total: x };
  }, [sheet.cols, widthOf]);

  function scrollToCell(pos: CellPos) {
    const el = scrollRef.current;
    if (!el) return;
    const top = pos.row * ROW_HEIGHT;
    const viewTop = el.scrollTop;
    const viewBottom = viewTop + el.clientHeight - HEADER_HEIGHT;
    if (top < viewTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > viewBottom) el.scrollTop = top + ROW_HEIGHT - (el.clientHeight - HEADER_HEIGHT);
    const left = colLefts.lefts[pos.col] ?? ROW_HEADER_WIDTH;
    const right = left + widthOf(sheet.cols[pos.col]);
    if (left - ROW_HEADER_WIDTH < el.scrollLeft) el.scrollLeft = left - ROW_HEADER_WIDTH;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }

  function select(next: Selection) {
    setSel(next);
    scrollToCell(next.focus);
  }

  // ── Scritture ────────────────────────────────────────────────────────────
  // Ogni azione dell'utente è un passo di annulla a sé, come in Excel: senza,
  // Yjs unirebbe le modifiche ravvicinate (captureTimeout) in un passo solo.
  const undoRef = useRef(undoManager);
  undoRef.current = undoManager;
  function newUndoStep() {
    undoRef.current?.stopCapturing();
  }

  function writeInput(rowId: string, colId: string, text: string) {
    newUndoStep();
    const key = cellKey(rowId, colId);
    const committed = commitInput(text, sheetFromDoc(ydoc));
    const write: CellWrite = { key, input: committed.input };
    const style = sheet.cells[key]?.style;
    if (committed.format && !style?.format) write.style = { ...style, format: committed.format };
    applyCellWrites(ydoc, [write]);
    awareness.onUpdate();
  }

  function clearSelection() {
    newUndoStep();
    applyCellWrites(
      ydoc,
      keysInBounds(sheet, bounds).map((key) => ({ key, input: null })),
    );
  }

  function patchStyle(patch: Partial<Record<keyof SheetStyle, unknown>>) {
    newUndoStep();
    patchCellStyles(ydoc, keysInBounds(sheet, bounds), patch);
  }

  function clearStyle() {
    newUndoStep();
    applyCellWrites(
      ydoc,
      keysInBounds(sheet, bounds).map((key) => ({ key, input: sheet.cells[key]?.input ?? null, style: null })),
    );
  }

  const structure: SheetStructureActions = {
    insertRows: (where) => {
      newUndoStep();
      const count = bounds.bottom - bounds.top + 1;
      const ids = insertRows(ydoc, where === "above" ? bounds.top : bounds.bottom + 1, count);
      if (where === "above" && ids.length > 0) {
        select({
          anchor: { ...active, row: active.row + ids.length },
          focus: { ...focus, row: focus.row + ids.length },
        });
      }
    },
    deleteRows: () => {
      newUndoStep();
      deleteRows(ydoc, sheet.rows.slice(bounds.top, bounds.bottom + 1));
    },
    insertCols: (where) => {
      newUndoStep();
      const count = bounds.right - bounds.left + 1;
      const ids = insertCols(ydoc, where === "left" ? bounds.left : bounds.right + 1, count);
      if (where === "left" && ids.length > 0) {
        select({
          anchor: { ...active, col: active.col + ids.length },
          focus: { ...focus, col: focus.col + ids.length },
        });
      }
    },
    deleteCols: () => {
      newUndoStep();
      deleteCols(ydoc, sheet.cols.slice(bounds.left, bounds.right + 1));
    },
  };

  // ── Modifica ─────────────────────────────────────────────────────────────
  function startEditing(source: Editing["source"], text?: string) {
    if (!editable) return;
    const initial = editableInput(sheet, activeKey);
    setEditing({
      rowId: sheet.rows[active.row],
      colId: sheet.cols[active.col],
      text: text ?? initial,
      initial,
      source,
    });
    awareness.onFocus();
  }

  /** Conferma la modifica in corso e sposta la cella attiva di (dRow, dCol). */
  function commitEditing(dRow = 0, dCol = 0) {
    const current = editingRef.current;
    if (!current) return;
    stopEditing();
    if (current.text !== current.initial) writeInput(current.rowId, current.colId, current.text);
    awareness.onBlur();
    const row = sheet.rows.indexOf(current.rowId);
    const col = sheet.cols.indexOf(current.colId);
    if (row >= 0 && col >= 0) {
      const next = clampPos({ row: row + dRow, col: col + dCol }, rowCount, colCount);
      select({ anchor: next, focus: next });
    }
    scrollRef.current?.focus({ preventScroll: true });
  }

  /**
   * Chiude la modifica anche nel ref, subito: spostare il fuoco sulla griglia
   * fa perdere il fuoco all'editor prima del nuovo render, e il suo onBlur
   * (che conferma) vedrebbe ancora la modifica aperta. Senza questo Esc
   * confermava invece di annullare.
   */
  function stopEditing() {
    editingRef.current = null;
    setEditing(null);
  }

  function cancelEditing() {
    stopEditing();
    awareness.onBlur();
    scrollRef.current?.focus({ preventScroll: true });
  }

  function onEditorKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      commitEditing(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === "Tab") {
      e.preventDefault();
      commitEditing(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEditing();
    }
  }

  // Il fuoco esce dall'editor (clic altrove): si conferma, tranne quando passa
  // fra cella e barra della formula, che modificano lo stesso testo.
  function onEditorBlur(e: React.FocusEvent<HTMLInputElement>) {
    const to = e.relatedTarget as Node | null;
    if (to && (to === cellInputRef.current || to === barInputRef.current)) return;
    if (editingRef.current) commitEditing();
  }

  // ── Mouse ────────────────────────────────────────────────────────────────
  const dragRef = useRef<"cells" | "rows" | "cols" | "reference" | null>(null);
  /** Inserimento di un riferimento in una formula: da dove nel testo, e la prima cella. */
  const referenceRef = useRef<{ start: number; anchor: CellPos } | null>(null);

  useEffect(() => {
    const up = () => {
      dragRef.current = null;
      referenceRef.current = null;
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  function referenceText(anchor: CellPos, to: CellPos): string {
    if (anchor.row === to.row && anchor.col === to.col) return cellRef(anchor);
    const b = selectionBounds({ anchor, focus: to });
    return `${cellRef({ row: b.top, col: b.left })}:${cellRef({ row: b.bottom, col: b.right })}`;
  }

  function onCellMouseDown(e: ReactMouseEvent, pos: CellPos) {
    if (e.button !== 0) {
      // Tasto destro fuori dalla selezione: la sposta lì, come in Excel.
      if (!inBounds(bounds, pos.row, pos.col)) select({ anchor: pos, focus: pos });
      return;
    }
    const current = editingRef.current;
    if (current && acceptsReference(current.text)) {
      // Formula in scrittura: il clic aggiunge il riferimento, non conferma.
      e.preventDefault();
      referenceRef.current = { start: current.text.length, anchor: pos };
      dragRef.current = "reference";
      setEditing({ ...current, text: current.text + cellRef(pos) });
      return;
    }
    if (current) commitEditing();
    e.preventDefault();
    scrollRef.current?.focus({ preventScroll: true });
    dragRef.current = "cells";
    select(e.shiftKey ? { anchor: active, focus: pos } : { anchor: pos, focus: pos });
  }

  function onCellMouseEnter(pos: CellPos) {
    if (dragRef.current === "cells") setSel((s) => ({ anchor: s.anchor, focus: pos }));
    else if (dragRef.current === "rows") setSel((s) => ({ anchor: s.anchor, focus: { row: pos.row, col: colCount - 1 } }));
    else if (dragRef.current === "cols") setSel((s) => ({ anchor: s.anchor, focus: { row: rowCount - 1, col: pos.col } }));
    else if (dragRef.current === "reference" && referenceRef.current) {
      const { start, anchor } = referenceRef.current;
      setEditing((cur) => (cur ? { ...cur, text: cur.text.slice(0, start) + referenceText(anchor, pos) } : cur));
    }
  }

  function onRowHeaderMouseDown(e: ReactMouseEvent, row: number) {
    if (e.button !== 0) {
      if (!(bounds.left === 0 && bounds.right === colCount - 1 && row >= bounds.top && row <= bounds.bottom)) {
        select({ anchor: { row, col: 0 }, focus: { row, col: colCount - 1 } });
      }
      return;
    }
    if (editingRef.current) commitEditing();
    e.preventDefault();
    scrollRef.current?.focus({ preventScroll: true });
    dragRef.current = "rows";
    const from = e.shiftKey ? active.row : row;
    setSel({ anchor: { row: from, col: 0 }, focus: { row, col: colCount - 1 } });
  }

  function onColHeaderMouseDown(e: ReactMouseEvent, col: number) {
    if (e.button !== 0) {
      if (!(bounds.top === 0 && bounds.bottom === rowCount - 1 && col >= bounds.left && col <= bounds.right)) {
        select({ anchor: { row: 0, col }, focus: { row: rowCount - 1, col } });
      }
      return;
    }
    if (editingRef.current) commitEditing();
    e.preventDefault();
    scrollRef.current?.focus({ preventScroll: true });
    dragRef.current = "cols";
    const from = e.shiftKey ? active.col : col;
    setSel({ anchor: { row: 0, col: from }, focus: { row: rowCount - 1, col } });
  }

  function onResizeStart(e: ReactMouseEvent, colId: string) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = widthOf(colId);
    let width = startWidth;
    const move = (ev: MouseEvent) => {
      width = clampColWidth(startWidth + ev.clientX - startX);
      setResizing({ colId, width });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setResizing(null);
      if (width !== startWidth) {
        newUndoStep();
        setColWidth(ydoc, colId, width);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  // ── Menu del tasto destro ────────────────────────────────────────────────
  const [menu, setMenu] = useState<Menu | null>(null);
  function openMenu(e: ReactMouseEvent, only?: Menu["only"]) {
    if (!editable) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, only });
  }

  // ── Tastiera ─────────────────────────────────────────────────────────────
  function move(dRow: number, dCol: number, extend: boolean) {
    const from = extend ? focus : active;
    const next = clampPos({ row: from.row + dRow, col: from.col + dCol }, rowCount, colCount);
    select(extend ? { anchor: active, focus: next } : { anchor: next, focus: next });
  }

  function onGridKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (editingRef.current || e.target !== scrollRef.current) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const page = Math.max(1, Math.floor(viewport.height / ROW_HEIGHT) - 1);

    if (mod && key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) undoManager?.redo();
      else undoManager?.undo();
      return;
    }
    if (mod && key.toLowerCase() === "y") {
      e.preventDefault();
      undoManager?.redo();
      return;
    }
    if (mod && key.toLowerCase() === "a") {
      e.preventDefault();
      setSel({ anchor: { row: 0, col: 0 }, focus: { row: rowCount - 1, col: colCount - 1 } });
      return;
    }
    if (editable && mod && key.toLowerCase() === "b") {
      e.preventDefault();
      patchStyle({ bold: sheet.cells[activeKey]?.style?.bold ? undefined : true });
      return;
    }
    if (editable && mod && key.toLowerCase() === "i") {
      e.preventDefault();
      patchStyle({ italic: sheet.cells[activeKey]?.style?.italic ? undefined : true });
      return;
    }

    switch (key) {
      case "ArrowUp":
        e.preventDefault();
        return mod ? move(-rowCount, 0, e.shiftKey) : move(-1, 0, e.shiftKey);
      case "ArrowDown":
        e.preventDefault();
        return mod ? move(rowCount, 0, e.shiftKey) : move(1, 0, e.shiftKey);
      case "ArrowLeft":
        e.preventDefault();
        return mod ? move(0, -colCount, e.shiftKey) : move(0, -1, e.shiftKey);
      case "ArrowRight":
        e.preventDefault();
        return mod ? move(0, colCount, e.shiftKey) : move(0, 1, e.shiftKey);
      case "PageDown":
        e.preventDefault();
        return move(page, 0, e.shiftKey);
      case "PageUp":
        e.preventDefault();
        return move(-page, 0, e.shiftKey);
      case "Home":
        e.preventDefault();
        return mod ? select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }) : move(0, -colCount, e.shiftKey);
      case "End":
        e.preventDefault();
        return move(0, colCount, e.shiftKey);
      case "Tab":
        e.preventDefault();
        return move(0, e.shiftKey ? -1 : 1, false);
      case "Enter":
        e.preventDefault();
        return move(e.shiftKey ? -1 : 1, 0, false);
      case "F2":
        e.preventDefault();
        return startEditing("cell");
      case "Delete":
      case "Backspace":
        if (!editable) return;
        e.preventDefault();
        return clearSelection();
    }
    // Un carattere stampabile comincia la modifica sostituendo il contenuto.
    if (editable && !mod && !e.altKey && key.length === 1) {
      e.preventDefault();
      startEditing("cell", key);
    }
  }

  // ── Appunti ──────────────────────────────────────────────────────────────
  const clipRef = useRef<SheetClip | null>(null);

  function onCopy(e: ClipboardEvent<HTMLDivElement>) {
    if (editingRef.current) return;
    e.preventDefault();
    const clip = copyBounds(sheet, values, bounds);
    clipRef.current = clip;
    e.clipboardData.setData("text/plain", clip.tsv);
  }

  function onCut(e: ClipboardEvent<HTMLDivElement>) {
    if (editingRef.current) return;
    onCopy(e);
    if (editable) clearSelection();
  }

  function onPaste(e: ClipboardEvent<HTMLDivElement>) {
    if (editingRef.current || !editable) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    newUndoStep();
    const clip = clipRef.current;
    const size = pasteSize(text, clip);
    // Righe e colonne che mancano si aggiungono in fondo (fino ai limiti).
    const missingRows = active.row + size.rows - rowCount;
    if (missingRows > 0) insertRows(ydoc, rowCount, missingRows);
    const missingCols = active.col + size.cols - colCount;
    if (missingCols > 0) insertCols(ydoc, colCount, missingCols);
    const axes = sheetFromDoc(ydoc);
    const writes = planPaste(text, active, clip, axes).map((w) => ({
      key: cellKey(axes.rows[w.row], axes.cols[w.col]),
      input: w.input,
      style: w.style,
    }));
    applyCellWrites(ydoc, writes);
    awareness.onUpdate();
    // Come in Excel, dopo l'incolla resta selezionata l'area incollata.
    const end = clampPos(
      { row: active.row + size.rows - 1, col: active.col + size.cols - 1 },
      axes.rows.length,
      axes.cols.length,
    );
    setSel({ anchor: active, focus: end });
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const editingPos =
    editing === null
      ? null
      : { row: sheet.rows.indexOf(editing.rowId), col: sheet.cols.indexOf(editing.colId) };
  const barText = editing ? editing.text : editableInput(sheet, activeKey);
  // Come in Excel: mentre si scrive una formula ogni riferimento colora la
  // sua area (anche quella che si sta trascinando col mouse).
  const editingText = editing?.text;
  const referenceMarks = useMemo(() => {
    if (!editingText?.startsWith("=")) return null;
    const marks = new Map<string, ReferenceMark>();
    formulaReferences(editingText).forEach((ref, i) => {
      const color = REFERENCE_COLORS[i % REFERENCE_COLORS.length];
      for (let r = ref.top; r <= Math.min(ref.bottom, rowCount - 1); r++) {
        for (let c = ref.left; c <= Math.min(ref.right, colCount - 1); c++) {
          marks.set(`${r}:${c}`, {
            color,
            top: r === ref.top,
            bottom: r === ref.bottom,
            left: c === ref.left,
            right: c === ref.right,
          });
        }
      }
    });
    return marks;
  }, [editingText, rowCount, colCount]);
  const hint = editing ? activeFunctionHint(editing.text) : null;
  const totalHeight = rowCount * ROW_HEIGHT;
  const visibleRows: number[] = [];
  for (let r = firstRow; r <= lastRow; r++) visibleRows.push(r);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {editable ? (
        <SheetToolbar
          style={sheet.cells[activeKey]?.style}
          canUndo={undoState.canUndo}
          canRedo={undoState.canRedo}
          onUndo={() => undoManager?.undo()}
          onRedo={() => undoManager?.redo()}
          onStyle={patchStyle}
          onClearStyle={clearStyle}
          structure={structure}
        />
      ) : null}

      {/* Barra della formula */}
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1 text-sm">
        <span className="w-16 shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-xs text-muted-foreground">
          {bounds.top === bounds.bottom && bounds.left === bounds.right
            ? cellRef(active)
            : `${cellRef({ row: bounds.top, col: bounds.left })}:${cellRef({ row: bounds.bottom, col: bounds.right })}`}
        </span>
        <span className="shrink-0 font-serif text-sm italic text-muted-foreground">fx</span>
        <div className="relative min-w-0 flex-1">
          <input
            ref={barInputRef}
            aria-label="Contenuto della cella"
            value={barText}
            readOnly={!editable}
            onFocus={() => {
              if (!editingRef.current) startEditing("bar");
              else setEditing((cur) => (cur ? { ...cur, source: "bar" } : cur));
            }}
            onChange={(e) => setEditing((cur) => (cur ? { ...cur, text: e.target.value } : cur))}
            onKeyDown={onEditorKeyDown}
            onBlur={onEditorBlur}
            className="h-7 w-full rounded-md border border-input bg-transparent px-2 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
          />
          {hint ? (
            <div className="absolute left-0 top-full z-40 mt-1 rounded-md border bg-popover px-2 py-1 text-xs shadow-md">
              <span className="font-mono font-medium">{hint.syntax}</span>
              <span className="ml-2 text-muted-foreground">{hint.description}</span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Griglia */}
      <div
        ref={scrollRef}
        role="grid"
        aria-label="Foglio"
        aria-rowcount={rowCount}
        aria-colcount={colCount}
        tabIndex={0}
        onKeyDown={onGridKeyDown}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
        onScroll={onScroll}
        onContextMenu={(e) => openMenu(e)}
        className="relative min-h-0 flex-1 overflow-auto outline-none"
      >
        <table
          className="border-separate border-spacing-0 text-sm"
          style={{ tableLayout: "fixed", width: colLefts.total }}
        >
          <colgroup>
            <col style={{ width: ROW_HEADER_WIDTH }} />
            {sheet.cols.map((id) => (
              <col key={id} style={{ width: widthOf(id) }} />
            ))}
          </colgroup>
          <thead>
            <tr style={{ height: HEADER_HEIGHT }}>
              <th
                className="sticky left-0 top-0 z-30 border-b border-r bg-muted"
                onMouseDown={(e) => {
                  e.preventDefault();
                  scrollRef.current?.focus({ preventScroll: true });
                  setSel({ anchor: { row: 0, col: 0 }, focus: { row: rowCount - 1, col: colCount - 1 } });
                }}
              >
                <span className="sr-only">Seleziona tutto</span>
              </th>
              {sheet.cols.map((id, c) => {
                const selected = c >= bounds.left && c <= bounds.right;
                return (
                  <th
                    key={id}
                    scope="col"
                    onMouseDown={(e) => onColHeaderMouseDown(e, c)}
                    onMouseEnter={() => onCellMouseEnter({ row: 0, col: c })}
                    onContextMenu={(e) => {
                      e.stopPropagation();
                      openMenu(e, "cols");
                    }}
                    className={cn(
                      "group/col sticky top-0 z-20 select-none border-b border-r bg-muted text-center text-xs font-medium text-muted-foreground",
                      selected && "bg-primary/15 text-foreground",
                    )}
                  >
                    {columnLabel(c)}
                    {editable ? (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Larghezza colonna ${columnLabel(c)}`}
                        onMouseDown={(e) => onResizeStart(e, id)}
                        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-primary/40"
                      />
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {firstRow > 0 ? (
              <tr style={{ height: firstRow * ROW_HEIGHT }} aria-hidden>
                <td colSpan={colCount + 1} />
              </tr>
            ) : null}
            {visibleRows.map((r) => {
              const rowId = sheet.rows[r];
              const rowSelected = r >= bounds.top && r <= bounds.bottom;
              return (
                <tr key={rowId} style={{ height: ROW_HEIGHT }}>
                  <th
                    scope="row"
                    onMouseDown={(e) => onRowHeaderMouseDown(e, r)}
                    onMouseEnter={() => onCellMouseEnter({ row: r, col: 0 })}
                    onContextMenu={(e) => {
                      e.stopPropagation();
                      openMenu(e, "rows");
                    }}
                    className={cn(
                      "sticky left-0 z-10 select-none border-b border-r bg-muted text-center text-xs font-normal text-muted-foreground",
                      rowSelected && "bg-primary/15 text-foreground",
                    )}
                  >
                    {r + 1}
                  </th>
                  {sheet.cols.map((colId, c) => {
                    const key = cellKey(rowId, colId);
                    const isEditing = editing?.source === "cell" && editingPos?.row === r && editingPos?.col === c;
                    return (
                      <SheetCellView
                        key={colId}
                        row={r}
                        col={c}
                        value={values.get(key) ?? null}
                        style={sheet.cells[key]?.style}
                        active={r === active.row && c === active.col}
                        selected={inBounds(bounds, r, c)}
                        remote={remote.get(key)}
                        reference={referenceMarks?.get(`${r}:${c}`)}
                        onMouseDown={onCellMouseDown}
                        onMouseEnter={onCellMouseEnter}
                        onDoubleClick={() => startEditing("cell")}
                        editor={
                          isEditing ? (
                            <input
                              ref={cellInputRef}
                              autoFocus
                              aria-label={`Modifica ${cellRef({ row: r, col: c })}`}
                              value={editing.text}
                              onChange={(e) => setEditing((cur) => (cur ? { ...cur, text: e.target.value } : cur))}
                              onKeyDown={onEditorKeyDown}
                              onBlur={onEditorBlur}
                              // Si allarga verso destra col testo, come in Excel, invece di farlo scorrere.
                              style={{ width: `max(100%, ${editing.text.length + 2}ch)` }}
                              className="absolute inset-y-0 left-0 z-10 h-full border-2 border-primary bg-background px-1.5 text-sm outline-none"
                            />
                          ) : null
                        }
                      />
                    );
                  })}
                </tr>
              );
            })}
            {lastRow < rowCount - 1 ? (
              <tr style={{ height: totalHeight - (lastRow + 1) * ROW_HEIGHT }} aria-hidden>
                <td colSpan={colCount + 1} />
              </tr>
            ) : null}
          </tbody>
        </table>

        {editable ? (
          <div className="sticky left-0 flex gap-2 px-2 py-2">
            {rowCount < SHEET_MAX_ROWS ? (
              <button
                type="button"
                onClick={() => {
                  newUndoStep();
                  insertRows(ydoc, rowCount, ADD_ROWS_STEP);
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3.5" />
                Aggiungi {Math.min(ADD_ROWS_STEP, SHEET_MAX_ROWS - rowCount)} righe
              </button>
            ) : null}
            {colCount < SHEET_MAX_COLS ? (
              <button
                type="button"
                onClick={() => {
                  newUndoStep();
                  insertCols(ydoc, colCount, 1);
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3.5" />
                Aggiungi colonna
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <DropdownMenu open={menu !== null} onOpenChange={(open) => !open && setMenu(null)}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="fixed size-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={(e) => {
          e.preventDefault();
          scrollRef.current?.focus({ preventScroll: true });
        }}>
          {menu?.only === undefined ? (
            <>
              <DropdownMenuItem onSelect={clearSelection}>Cancella contenuto</DropdownMenuItem>
              <DropdownMenuItem onSelect={clearStyle}>Togli formattazione</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <SheetStructureItems actions={structure} only={menu?.only} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const SheetCellView = memo(function SheetCellView({
  row,
  col,
  value,
  style,
  active,
  selected,
  remote,
  reference,
  editor,
  onMouseDown,
  onMouseEnter,
  onDoubleClick,
}: {
  row: number;
  col: number;
  value: SheetValue;
  style: SheetStyle | undefined;
  active: boolean;
  selected: boolean;
  remote: RemoteCursor | undefined;
  reference: ReferenceMark | undefined;
  editor: React.ReactNode;
  onMouseDown: (e: ReactMouseEvent, pos: CellPos) => void;
  onMouseEnter: (pos: CellPos) => void;
  onDoubleClick: () => void;
}) {
  const text = formatValue(value, style?.format);
  const autoAlign =
    typeof value === "number" ? "right" : typeof value === "boolean" || isSheetError(value) ? "center" : "left";
  return (
    <td
      role="gridcell"
      aria-selected={selected}
      onMouseDown={(e) => onMouseDown(e, { row, col })}
      onMouseEnter={() => onMouseEnter({ row, col })}
      onDoubleClick={onDoubleClick}
      title={remote ? remote.name : undefined}
      className={cn(
        "relative whitespace-nowrap border-b border-r px-1.5",
        // In modifica l'editor deve poter uscire dalla cella (vedi sopra).
        editor ? "overflow-visible" : "overflow-hidden text-ellipsis",
        isSheetError(value) && "text-destructive",
      )}
      style={{
        textAlign: style?.align ?? autoAlign,
        fontWeight: style?.bold ? 600 : undefined,
        fontStyle: style?.italic ? "italic" : undefined,
        color: style?.color ?? (style?.bg ? TEXT_ON_FILL : undefined),
        background: style?.bg,
        boxShadow: active
          ? "inset 0 0 0 2px var(--color-primary, #2563eb)"
          : reference
            ? referenceBorder(reference)
            : remote
              ? `inset 0 0 0 2px ${remote.color}`
              : undefined,
      }}
    >
      {selected && !active && !reference ? (
        <span aria-hidden className="pointer-events-none absolute inset-0 bg-primary/10" />
      ) : null}
      {reference ? (
        <span
          aria-hidden
          data-reference-color={reference.color}
          className="pointer-events-none absolute inset-0 opacity-15"
          style={{ background: reference.color }}
        />
      ) : null}
      {text}
      {editor}
    </td>
  );
});

/** Bordo dell'area di un riferimento: solo sui lati esterni dell'intervallo. */
function referenceBorder({ color, top, right, bottom, left }: ReferenceMark): string {
  const sides = [
    top ? `inset 0 2px 0 0 ${color}` : null,
    bottom ? `inset 0 -2px 0 0 ${color}` : null,
    left ? `inset 2px 0 0 0 ${color}` : null,
    right ? `inset -2px 0 0 0 ${color}` : null,
  ].filter(Boolean);
  return sides.length > 0 ? sides.join(", ") : "none";
}
