"use client";

import { useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRome } from "@/lib/datetime";
import { StatusBadge } from "@/lib/status-badge";
import { initials, userAvatarStyle } from "@/lib/user-color";
import type { UserListItem, UserModuleAccessMap } from "@/modules/users/user.types";
import { UserEditDialog } from "./user-edit-dialog";

export function UserList({
  users,
  canManage,
  actorIsOwner,
  emailLocked = false,
  moduleAccessByUser,
}: {
  users: UserListItem[];
  canManage: boolean;
  actorIsOwner: boolean;
  /** Azienda in prova nata dalla registrazione: l'email degli utenti non si cambia da qui. */
  emailLocked?: boolean;
  moduleAccessByUser: Record<string, UserModuleAccessMap>;
}) {
  const [editing, setEditing] = useState<UserListItem | null>(null);

  return (
    <>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12" />
              <TableHead>Nome</TableHead>
              <TableHead className="hidden sm:table-cell">Email</TableHead>
              <TableHead>Ruolo</TableHead>
              <TableHead>Stato</TableHead>
              <TableHead className="hidden md:table-cell">Aggiunto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow
                key={u.id}
                className={
                  canManage
                    ? "cursor-pointer transition-colors hover:bg-muted/40"
                    : undefined
                }
                onClick={canManage ? () => setEditing(u) : undefined}
              >
                <TableCell>
                  <Avatar className="h-8 w-8">
                    <AvatarFallback
                      style={userAvatarStyle(u.id)}
                      className="text-xs font-semibold"
                    >
                      {initials(u.name)}
                    </AvatarFallback>
                  </Avatar>
                </TableCell>
                <TableCell className="font-medium">{u.name}</TableCell>
                <TableCell className="hidden sm:table-cell text-muted-foreground text-sm">
                  {u.email}
                </TableCell>
                <TableCell>
                  <StatusBadge kind="role" value={u.role} />
                </TableCell>
                <TableCell>
                  <StatusBadge kind="userActivity" value={u.isActive ? "active" : "inactive"} />
                </TableCell>
                <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                  {formatRome(u.createdAt, {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {canManage && editing ? (
        <UserEditDialog
          key={editing.id}
          user={editing}
          open
          onClose={() => setEditing(null)}
          actorIsOwner={actorIsOwner}
          emailLocked={emailLocked}
          moduleAccess={moduleAccessByUser[editing.id] ?? []}
        />
      ) : null}
    </>
  );
}
