"use client";

import { PenTool } from "lucide-react";
import { parseScene } from "@/lib/collab/canvas";
import { cn } from "@/lib/utils";

/** Cap prestazionale: oltre questo numero di elementi il disegno smette di
 * aggiungere dettaglio percepibile in una miniatura di poche decine di px. */
const MAX_ELEMENTS = 80;
/** Margine attorno al bounding box, in frazione della sua dimensione. */
const PADDING_RATIO = 0.08;

/**
 * Sottoinsieme dei campi Excalidraw usati per il rendering — il resto (colori,
 * font, roundness…) è ignorato di proposito: la miniatura è una silhouette
 * monocromatica, non un render fedele.
 */
interface ThumbElement {
  id?: unknown;
  type?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  angle?: unknown;
  points?: unknown;
  backgroundColor?: unknown;
  isDeleted?: unknown;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function points(el: ThumbElement): [number, number][] {
  if (!Array.isArray(el.points)) return [];
  const out: [number, number][] = [];
  for (const p of el.points) {
    if (Array.isArray(p) && p.length >= 2) out.push([num(p[0]), num(p[1])]);
  }
  return out;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Bounding box assoluto dell'elemento (niente rotazione: approssimazione
 * accettabile per una miniatura di pochi mm). */
function elementBounds(el: ThumbElement): Bounds | null {
  const x = num(el.x);
  const y = num(el.y);
  const pts = points(el);
  if (pts.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of pts) {
      const ax = x + px;
      const ay = y + py;
      if (ax < minX) minX = ax;
      if (ay < minY) minY = ay;
      if (ax > maxX) maxX = ax;
      if (ay > maxY) maxY = ay;
    }
    return { minX, minY, maxX, maxY };
  }
  const w = num(el.width);
  const h = num(el.height);
  return { minX: x, minY: y, maxX: x + w, maxY: y + h };
}

/** Attributi comuni ai tratti — `vector-effect` mantiene lo spessore costante
 * qualunque sia lo scale imposto dal `viewBox`. */
const STROKE_PROPS = {
  stroke: "currentColor",
  strokeWidth: 1,
  vectorEffect: "non-scaling-stroke" as const,
};

function renderElement(el: ThumbElement, key: string): React.ReactNode {
  const x = num(el.x);
  const y = num(el.y);
  const w = num(el.width);
  const h = num(el.height);
  const angleRad = num(el.angle);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const transform = angleRad ? `rotate(${(angleRad * 180) / Math.PI} ${cx} ${cy})` : undefined;
  const hasFill =
    typeof el.backgroundColor === "string" &&
    el.backgroundColor !== "transparent" &&
    el.backgroundColor !== "";
  const fillProps = hasFill ? { fill: "currentColor", fillOpacity: 0.06 } : { fill: "none" };

  switch (el.type) {
    case "rectangle":
      return (
        <rect key={key} x={x} y={y} width={w} height={h} rx={2} transform={transform} {...fillProps} {...STROKE_PROPS} />
      );
    case "ellipse":
      return (
        <ellipse key={key} cx={cx} cy={cy} rx={Math.abs(w) / 2} ry={Math.abs(h) / 2} transform={transform} {...fillProps} {...STROKE_PROPS} />
      );
    case "diamond": {
      const pts = `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`;
      return <polygon key={key} points={pts} transform={transform} {...fillProps} {...STROKE_PROPS} />;
    }
    case "line":
    case "arrow": {
      const pts = points(el)
        .map(([px, py]) => `${x + px},${y + py}`)
        .join(" ");
      return <polyline key={key} points={pts} fill="none" {...STROKE_PROPS} />;
    }
    case "freedraw": {
      // Ogni 3° punto: una silhouette leggibile senza disegnare l'intero
      // percorso (un freedraw può avere centinaia di punti).
      const sampled = points(el).filter((_, i, arr) => i % 3 === 0 || i === arr.length - 1);
      const pts = sampled.map(([px, py]) => `${x + px},${y + py}`).join(" ");
      return (
        <polyline
          key={key}
          points={pts}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          {...STROKE_PROPS}
        />
      );
    }
    case "text": {
      // Nessun testo reale: una barra sottile sulla baseline basta a far
      // riconoscere "qui c'era scritto qualcosa".
      const th = Math.max(h * 0.15, 1);
      return <rect key={key} x={x} y={y + h - th} width={w} height={th} fill="currentColor" fillOpacity={0.35} />;
    }
    default:
      // image / frame / altro: un rettangolo semplice basta a marcarne l'area.
      return <rect key={key} x={x} y={y} width={w} height={h} rx={2} transform={transform} {...fillProps} {...STROKE_PROPS} />;
  }
}

function CanvasThumbFallback({ className }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label="Canvas vuoto"
      className={cn(
        "flex flex-col items-center justify-center gap-1 rounded-md border bg-muted/20 text-muted-foreground/70",
        className,
      )}
    >
      <PenTool className="size-4" />
      <span className="text-xs">Canvas vuoto</span>
    </div>
  );
}

/**
 * Miniatura leggera di una nota CANVAS: legge la proiezione JSON salvata in
 * `Note.content` (v. `parseScene` in `@/lib/collab/canvas`, che accetta sia
 * l'array legacy `[…]` sia l'envelope `{ elements, files }` e già scarta il
 * JSON non valido) e disegna una silhouette monocromatica via `<svg>` inline —
 * nessuna dipendenza da Excalidraw, sta bene sia in griglia (poche decine di
 * px) sia nella quick-view.
 */
export function CanvasThumb({ content, className }: { content: string; className?: string }) {
  let elements: ThumbElement[] = [];
  try {
    const scene = parseScene(content);
    elements = (scene.elements as ThumbElement[]).filter((el) => el.isDeleted !== true).slice(0, MAX_ELEMENTS);
  } catch {
    elements = [];
  }

  if (elements.length === 0) return <CanvasThumbFallback className={className} />;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = elementBounds(el);
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) {
    return <CanvasThumbFallback className={className} />;
  }

  const w = Math.max(maxX - minX, 1);
  const h = Math.max(maxY - minY, 1);
  const padX = w * PADDING_RATIO;
  const padY = h * PADDING_RATIO;
  const viewBox = `${minX - padX} ${minY - padY} ${w + padX * 2} ${h + padY * 2}`;

  return (
    <div
      role="img"
      aria-label="Anteprima canvas"
      className={cn(
        "w-full overflow-hidden rounded-md border bg-muted/20 text-muted-foreground/70",
        className,
      )}
    >
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
        {elements.map((el, i) => renderElement(el, typeof el.id === "string" ? el.id : String(i)))}
      </svg>
    </div>
  );
}
