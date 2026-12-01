"use client";

import { useCallback, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import { Copy, GripVertical, Plus, Trash2 } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  canTurnInto,
  deleteBlock,
  duplicateBlock,
  insertBelowWithSlash,
  selectInside,
  type BlockTarget,
} from "./block-actions";
import { TURN_INTO_OPTIONS } from "./turn-into";

/**
 * Costante di modulo, come `onNodeChange` in `useCallback`: DragHandle
 * ri-registra il plugin quando queste props cambiano identità, e con valori
 * inline succedeva a ogni render (a ogni tasto nel titolo della nota), con
 * l'editor riconfigurato e il documento ricostruito da Yjs ogni volta.
 */
const POSITION_CONFIG = { placement: "left-start", strategy: "absolute" } as const;

const itemClass =
  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent disabled:pointer-events-none disabled:opacity-50";

/**
 * Maniglia dei blocchi stile Notion, a sinistra del blocco sotto il mouse:
 * "+" apre una riga nuova col menu `/`, "⋮⋮" si trascina per spostare il
 * blocco e al click apre il menu (Trasforma in, Duplica, Elimina).
 *
 * Solo nella pagina nota a tutto schermo (vedi CollabEditor `blockHandle`):
 * è l'unico layout con margine a sinistra per la maniglia. Nascosta sotto
 * `sm` (niente trascinamento touch in questa versione).
 *
 * Il menu è un Popover aperto al CLICK: un DropdownMenu Radix si aprirebbe al
 * pointerdown, cioè all'inizio di ogni trascinamento. Mentre è aperto la
 * maniglia è bloccata (meta `lockDragHandle`), così non insegue il mouse.
 */
export function BlockHandle({ editor }: { editor: Editor }) {
  const hovered = useRef<BlockTarget | null>(null);
  const [menuTarget, setMenuTarget] = useState<BlockTarget | null>(null);

  const trackHovered = useCallback(({ node, pos }: { node: BlockTarget["node"] | null; pos: number }) => {
    hovered.current = node ? { node, pos } : null;
  }, []);

  function setLocked(locked: boolean) {
    editor.commands.setMeta("lockDragHandle", locked);
  }

  function openMenu() {
    if (!hovered.current) return;
    setMenuTarget(hovered.current);
    setLocked(true);
  }

  function closeMenu() {
    setMenuTarget(null);
    setLocked(false);
  }

  function run(action: (target: BlockTarget) => void) {
    if (menuTarget) action(menuTarget);
    closeMenu();
  }

  return (
    <DragHandle
      editor={editor}
      onNodeChange={trackHovered}
      computePositionConfig={POSITION_CONFIG}
    >
      <div className="hidden items-center gap-0.5 pr-1 text-muted-foreground sm:flex">
        <button
          type="button"
          title="Aggiungi un blocco sotto"
          aria-label="Aggiungi un blocco sotto"
          className="flex size-6 items-center justify-center rounded hover:bg-accent hover:text-foreground"
          onClick={() => hovered.current && insertBelowWithSlash(editor, hovered.current)}
        >
          <Plus className="size-4" />
        </button>
        <Popover open={menuTarget !== null} onOpenChange={(open) => (open ? openMenu() : closeMenu())}>
          <PopoverAnchor asChild>
            <button
              type="button"
              title="Trascina per spostare, clic per il menu"
              aria-label="Menu del blocco"
              className="flex size-6 cursor-grab items-center justify-center rounded hover:bg-accent hover:text-foreground active:cursor-grabbing"
              onClick={() => (menuTarget ? closeMenu() : openMenu())}
            >
              <GripVertical className="size-4" />
            </button>
          </PopoverAnchor>
          <PopoverContent side="left" align="start" className="w-52 p-1">
            <div role="menu" aria-label="Azioni blocco">
              {menuTarget && canTurnInto(menuTarget.node) ? (
                <>
                  <div className="px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground">Trasforma in</div>
                  {TURN_INTO_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="menuitem"
                        className={itemClass}
                        onClick={() => run((target) => selectInside(editor, target) && option.run(editor))}
                      >
                        <Icon className="size-4" />
                        {option.label}
                      </button>
                    );
                  })}
                  <div className="my-1 h-px bg-border" />
                </>
              ) : null}
              <button type="button" role="menuitem" className={itemClass} onClick={() => run((t) => duplicateBlock(editor, t))}>
                <Copy className="size-4" />
                Duplica
              </button>
              <button
                type="button"
                role="menuitem"
                className={cn(itemClass, "text-destructive")}
                onClick={() => run((t) => deleteBlock(editor, t))}
              >
                <Trash2 className="size-4" />
                Elimina
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </DragHandle>
  );
}
