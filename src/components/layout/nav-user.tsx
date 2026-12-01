"use client";

import { LayoutDashboard, LogOut, Settings, User } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { logoutAction } from "@/app/dashboard/_components/logout-action";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { initials, userAvatarStyle } from "@/lib/user-color";

interface NavUserProps {
  user: {
    id: string;
    name: string;
    email: string;
  };
  /** Solo per un amministratore della piattaforma (lo decide il layout). */
  showPlatformPanel?: boolean;
}

/** Menu account in alto a destra nella topbar: avatar che apre profilo, impostazioni ed esci. */
export function NavUser({ user, showPlatformPanel }: NavUserProps) {
  // Stesse iniziali e stesso colore degli avatar su kanban, elenco utenti e
  // menzioni: la pastiglia in topbar è la propria, e riconoscersi lì rende
  // riconoscibile tutto il resto.
  const sigla = initials(user.name);
  const stile = userAvatarStyle(user.id);
  // Aperto col mouse: alla chiusura Radix riporterebbe il focus sul trigger
  // e l'anello di focus comparirebbe solo a menu chiuso. Da tastiera invece
  // il focus di ritorno serve, quindi lo si annulla solo per il puntatore.
  const apertoColPuntatore = useRef(false);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account"
          title={user.name}
          onPointerDown={() => (apertoColPuntatore.current = true)}
          onKeyDown={() => (apertoColPuntatore.current = false)}
          className="shrink-0 cursor-pointer rounded-full outline-none ring-offset-2 ring-offset-background transition-shadow hover:ring-2 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:ring-2 data-[state=open]:ring-ring"
        >
          <Avatar className="h-8 w-8">
            <AvatarFallback style={stile} className="text-xs font-semibold">
              {sigla}
            </AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-56 rounded-lg"
        align="end"
        sideOffset={6}
        onCloseAutoFocus={(e) =>
          apertoColPuntatore.current && e.preventDefault()
        }
      >
        <div className="flex items-center gap-2 px-2 py-1.5">
          <Avatar className="h-8 w-8 rounded-lg">
            <AvatarFallback style={stile} className="rounded-lg text-xs font-semibold">
              {sigla}
            </AvatarFallback>
          </Avatar>
          <div className="grid text-left text-sm leading-tight">
            <span className="truncate font-medium">{user.name}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email}</span>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link href="/dashboard/profilo">
              <User className="mr-2 h-4 w-4" />
              Profilo
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/dashboard/impostazioni">
              <Settings className="mr-2 h-4 w-4" />
              Impostazioni
            </Link>
          </DropdownMenuItem>
          {showPlatformPanel && (
            <DropdownMenuItem asChild>
              <Link href="/piattaforma">
                <LayoutDashboard className="mr-2 h-4 w-4" />
                Pannello
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => logoutAction()}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Esci
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
