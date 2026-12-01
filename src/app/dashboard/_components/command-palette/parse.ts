import { findCommandBySlash } from "./commands";
import type { PaletteCommand } from "./types";

export interface ParsedSlash {
  /** True se l'input inizia con "/". */
  isSlash: boolean;
  /** Comando di creazione che combacia esattamente con la keyword, se esiste. */
  command: PaletteCommand | null;
  /** Argomento testuale dopo la keyword (trimmed). */
  arg: string;
}

/**
 * Interpreta un input "/keyword resto" individuando il comando e l'argomento.
 * Non applica nessun filtro di permesso: passa la lista già filtrata.
 */
export function parseSlashInput(
  raw: string,
  commands: PaletteCommand[],
): ParsedSlash {
  if (!raw.startsWith("/")) {
    return { isSlash: false, command: null, arg: "" };
  }
  const body = raw.slice(1);
  const spaceIdx = body.indexOf(" ");
  const keyword = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
  const arg = spaceIdx === -1 ? "" : body.slice(spaceIdx + 1).trim();
  const command = keyword ? findCommandBySlash(keyword, commands) : null;
  return { isSlash: true, command, arg };
}
