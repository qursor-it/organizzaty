"use client";

import type { ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import {
  BetweenHorizontalEnd,
  BetweenVerticalEnd,
  ChevronDown,
  CircleCheck,
  ImagePlus,
  Info,
  ListCollapse,
  Minus,
  Plus,
  SquareCode,
  Table,
  TableColumnsSplit,
  TableRowsSplit,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { insertOpenToggle } from "./details-commands";
import { uploadImageFromPicker, type ImageUploadConfig } from "./image-upload-plugin";

/**
 * Menu a tendina della toolbar: raggruppano i blocchi meno frequenti
 * ("Inserisci") e i comandi di tabella ("Tabella", solo col cursore in una
 * tabella), così la toolbar resta su una riga nella pagina nota.
 *
 * `onCloseAutoFocus` annullato: alla chiusura Radix riporterebbe il focus sul
 * pulsante, togliendolo all'editor dove il comando l'ha appena rimesso.
 */
function ToolbarMenu({
  label,
  icon,
  active,
  disabled,
  children,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        disabled={disabled}
        title={label}
        aria-label={label}
        className={cn(
          "flex h-7 items-center gap-0.5 rounded px-1 text-sm transition-colors hover:bg-accent data-[state=open]:bg-accent",
          active && "bg-accent text-accent-foreground",
          disabled && "cursor-not-allowed opacity-40",
        )}
      >
        {icon}
        <ChevronDown className="size-3 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60" onCloseAutoFocus={(event) => event.preventDefault()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Item({
  icon,
  children,
  onSelect,
  disabled,
}: {
  icon: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <DropdownMenuItem onSelect={onSelect} disabled={disabled}>
      {icon}
      {children}
    </DropdownMenuItem>
  );
}

export function InsertMenu({
  editor,
  imageUpload,
  inTable,
  active,
}: {
  editor: Editor | null;
  imageUpload?: ImageUploadConfig;
  inTable: boolean;
  /** Il cursore è in un blocco di questo menu (toggle, callout, codice). */
  active: boolean;
}) {
  const icon = "size-4";
  return (
    <ToolbarMenu label="Inserisci" icon={<Plus className="h-4 w-4" />} active={active} disabled={!editor}>
      {editor ? (
        <>
          <Item
            icon={<Table className={icon} />}
            // Niente tabelle dentro le tabelle (come il vecchio pulsante).
            disabled={inTable}
            onSelect={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          >
            Tabella
          </Item>
          {imageUpload ? (
            <Item icon={<ImagePlus className={icon} />} onSelect={() => void uploadImageFromPicker(editor, imageUpload)}>
              Immagine
            </Item>
          ) : null}
          <DropdownMenuSeparator />
          <Item
            icon={<ListCollapse className={icon} />}
            onSelect={() =>
              editor.isActive("details") ? editor.chain().focus().unsetDetails().run() : insertOpenToggle(editor)
            }
          >
            {editor.isActive("details") ? "Togli toggle" : "Toggle"}
          </Item>
          <Item icon={<Info className={icon} />} onSelect={() => editor.chain().focus().setCallout("info").run()}>
            Callout informativo
          </Item>
          <Item icon={<TriangleAlert className={icon} />} onSelect={() => editor.chain().focus().setCallout("warning").run()}>
            Callout di attenzione
          </Item>
          <Item icon={<CircleCheck className={icon} />} onSelect={() => editor.chain().focus().setCallout("success").run()}>
            Callout positivo
          </Item>
          {editor.isActive("callout") ? (
            <Item icon={<Info className={icon} />} onSelect={() => editor.chain().focus().toggleCallout().run()}>
              Togli callout
            </Item>
          ) : null}
          <DropdownMenuSeparator />
          <Item icon={<SquareCode className={icon} />} onSelect={() => editor.chain().focus().toggleCodeBlock().run()}>
            Blocco di codice
          </Item>
          <Item icon={<Minus className={icon} />} onSelect={() => editor.chain().focus().setHorizontalRule().run()}>
            Divisore
          </Item>
        </>
      ) : null}
    </ToolbarMenu>
  );
}

export function TableMenu({ editor }: { editor: Editor }) {
  const icon = "size-4";
  return (
    <ToolbarMenu label="Tabella" icon={<Table className="h-4 w-4" />} active>
      <Item icon={<BetweenHorizontalEnd className={icon} />} onSelect={() => editor.chain().focus().addRowAfter().run()}>
        Aggiungi riga sotto
      </Item>
      <Item icon={<BetweenVerticalEnd className={icon} />} onSelect={() => editor.chain().focus().addColumnAfter().run()}>
        Aggiungi colonna a destra
      </Item>
      <DropdownMenuSeparator />
      <Item icon={<TableRowsSplit className={icon} />} onSelect={() => editor.chain().focus().deleteRow().run()}>
        Elimina riga
      </Item>
      <Item icon={<TableColumnsSplit className={icon} />} onSelect={() => editor.chain().focus().deleteColumn().run()}>
        Elimina colonna
      </Item>
      <Item icon={<Trash2 className={icon} />} onSelect={() => editor.chain().focus().deleteTable().run()}>
        Elimina tabella
      </Item>
    </ToolbarMenu>
  );
}
