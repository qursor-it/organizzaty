"use client";

import { useTheme } from "next-themes";
import { useEffect } from "react";
import type { Theme } from "@/generated/prisma/client";

/**
 * Allinea next-themes al tema risolto lato server (preferenza utente dal DB →
 * default applicazione → system). La fonte di verità è il database, così la
 * preferenza segue l'utente su qualunque dispositivo.
 */
export function ThemeSync({ theme }: { theme: Theme }) {
  const { setTheme } = useTheme();
  useEffect(() => {
    setTheme(theme);
  }, [theme, setTheme]);
  return null;
}
