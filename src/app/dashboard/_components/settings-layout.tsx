"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/**
 * Impaginazione delle pagine di configurazione (Profilo, Impostazioni): un
 * indice delle sezioni e **una sezione alla volta**.
 *
 * Prima le due pagine erano una pila di card e form da scorrere fino in fondo
 * per trovare la voce giusta. Qui l'indice sta a sinistra (fisso mentre si
 * scorre) da `lg`, e diventa una riga di chip incollata in alto sotto.
 *
 * Le sezioni non attive restano montate e nascoste: un campo modificato e non
 * ancora salvato non si perde passando a un'altra sezione e tornando indietro.
 *
 * La sezione aperta sta nell'hash dell'URL, così un link può portare dritto a
 * una sezione (`#notifiche`) o a un elemento dentro di essa
 * (`#cancella-azienda`, `#lascia-azienda`): si apre la sezione che lo contiene.
 */
export interface SettingsNavItem {
  /** Id della `SettingsSection`, ed è anche l'hash dell'URL. */
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface SettingsNavGroup {
  label?: string;
  items: SettingsNavItem[];
}

const ActiveContext = createContext<string | null>(null);

/** Sezione da aprire per un hash: la sezione stessa o quella che contiene l'elemento. */
function sectionForHash(hash: string, ids: string[]): string | null {
  const target = decodeURIComponent(hash.replace(/^#/, ""));
  if (!target) return null;
  if (ids.includes(target)) return target;
  const owner = document.getElementById(target)?.closest<HTMLElement>("[data-settings-section]");
  return owner && ids.includes(owner.id) ? owner.id : null;
}

export function SettingsLayout({
  groups,
  label,
  children,
}: {
  groups: SettingsNavGroup[];
  /** Nome della navigazione per gli screen reader. */
  label: string;
  children: ReactNode;
}) {
  const items = groups.flatMap((g) => g.items);
  const ids = items.map((i) => i.id);
  const [active, setActive] = useState(ids[0] ?? null);
  const contentRef = useRef<HTMLDivElement>(null);
  const idsKey = ids.join(",");

  // Hash all'apertura e a ogni cambio (link interni, indietro del browser).
  useEffect(() => {
    const list = idsKey.split(",");
    function fromHash() {
      const id = sectionForHash(window.location.hash, list);
      if (!id) return;
      setActive(id);
      const target = window.location.hash.slice(1);
      // Un'ancora dentro la sezione: ci si arriva dopo che la sezione è visibile.
      if (target !== id) {
        requestAnimationFrame(() => document.getElementById(decodeURIComponent(target))?.scrollIntoView({ block: "start" }));
      }
    }
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [idsKey]);

  const open = useCallback((id: string) => {
    setActive(id);
    // replaceState: cambiare sezione non deve riempire la cronologia.
    window.history.replaceState(null, "", `#${id}`);
    requestAnimationFrame(() => {
      const content = contentRef.current;
      if (content && content.getBoundingClientRect().top < 0) content.scrollIntoView({ block: "start" });
      // Il focus va al titolo della sezione: chi usa uno screen reader sente dove è arrivato.
      document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
    });
  }, []);

  return (
    <ActiveContext.Provider value={active}>
      <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10">
        <nav
          aria-label={label}
          className="sticky top-0 z-20 -mx-4 mb-6 border-b bg-background/95 px-4 backdrop-blur-sm md:-mx-6 md:px-6 lg:top-6 lg:mx-0 lg:mb-0 lg:self-start lg:border-b-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none"
        >
          {/* Sotto `lg`: una riga di chip scorrevole, senza i nomi dei gruppi. */}
          <div className="flex gap-1.5 overflow-x-auto py-2 lg:hidden">
            {items.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={active === item.id ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  open(item.id);
                }}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors",
                  active === item.id
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                )}
              >
                {item.label}
              </a>
            ))}
          </div>

          {/* Da `lg`: colonna a gruppi, come la sidebar. */}
          <div className="hidden space-y-5 lg:block">
            {groups.map((group, gi) => (
              <div key={group.label ?? gi} className="space-y-1">
                {group.label ? (
                  <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {group.label}
                  </p>
                ) : null}
                <ul className="space-y-0.5">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        aria-current={active === item.id ? "page" : undefined}
                        onClick={(e) => {
                          e.preventDefault();
                          open(item.id);
                        }}
                        className={cn(
                          "flex h-8 items-center gap-2 rounded-md px-2 text-sm transition-colors [&_svg]:size-4 [&_svg]:shrink-0",
                          active === item.id
                            ? "bg-sidebar-accent font-medium text-foreground"
                            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                        )}
                      >
                        {item.icon}
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <div ref={contentRef} className="min-w-0 scroll-mt-16 lg:max-w-4xl">
          {children}
        </div>
      </div>
    </ActiveContext.Provider>
  );
}

/**
 * Una sezione della pagina: titolo, descrizione e il suo contenuto (card,
 * form). Visibile solo se è quella aperta nell'indice.
 */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const active = useContext(ActiveContext);
  return (
    <section
      id={id}
      data-settings-section
      aria-labelledby={`${id}-title`}
      hidden={active !== id}
      className="space-y-6"
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
