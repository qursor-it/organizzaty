"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

interface ContactRow {
  firstName: string;
  lastName: string;
  role: string;
  email: string;
  phone: string;
  isPrimary: boolean;
}

const EMPTY_ROW: ContactRow = {
  firstName: "",
  lastName: "",
  role: "",
  email: "",
  phone: "",
  isPrimary: false,
};

/** Contatti facoltativi (0 o più) creati insieme al lead. */
export function LeadContactsEditor() {
  const [rows, setRows] = useState<ContactRow[]>([]);

  const setRow = (i: number, patch: Partial<ContactRow>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => [...rs, { ...EMPTY_ROW }]);
  const removeRow = (i: number) => setRows((rs) => rs.filter((_, idx) => idx !== i));

  const payload = rows
    .filter((r) => r.firstName.trim().length > 0)
    .map((r) => ({
      firstName: r.firstName,
      lastName: r.lastName || undefined,
      role: r.role || undefined,
      email: r.email || undefined,
      phone: r.phone || undefined,
      isPrimary: r.isPrimary,
    }));

  return (
    <div className="space-y-3">
      <input type="hidden" name="contacts" value={JSON.stringify(payload)} />
      <div className="flex items-center justify-between">
        <Label>Contatti (facoltativo)</Label>
        <Button type="button" variant="outline" size="sm" onClick={addRow}>
          + Aggiungi contatto
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="Nessun contatto" hint="Aggiungine uno con il modulo qui sotto." />
      ) : (
        <div className="space-y-3">
          {rows.map((r, i) => (
            <div key={i} className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-muted-foreground">
                  Contatto {i + 1}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => removeRow(i)}>
                  Rimuovi
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Nome</Label>
                  <Input
                    value={r.firstName}
                    onChange={(e) => setRow(i, { firstName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Cognome</Label>
                  <Input
                    value={r.lastName}
                    onChange={(e) => setRow(i, { lastName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Ruolo</Label>
                  <Input
                    value={r.role}
                    onChange={(e) => setRow(i, { role: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Email</Label>
                  <Input
                    type="email"
                    value={r.email}
                    onChange={(e) => setRow(i, { email: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Telefono</Label>
                  <Input
                    value={r.phone}
                    onChange={(e) => setRow(i, { phone: e.target.value })}
                  />
                </div>
                <div className="flex items-center gap-2 pt-6">
                  <input
                    id={`contact-primary-${i}`}
                    type="checkbox"
                    className="h-4 w-4"
                    checked={r.isPrimary}
                    onChange={(e) => setRow(i, { isPrimary: e.target.checked })}
                  />
                  <Label htmlFor={`contact-primary-${i}`} className="text-xs text-muted-foreground">
                    Primario
                  </Label>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
