/**
 * Stile della X che chiude dialog, sheet e modal responsive: un pulsante a
 * icona come gli altri dell'app (quadrato, grigio, sfondo al passaggio),
 * invece dell'icona nuda e semitrasparente di shadcn. Uno solo, così tutte le
 * finestre si chiudono allo stesso modo. La posizione la decide chi lo usa.
 */
export const CLOSE_BUTTON_CLASS =
  "absolute flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";
