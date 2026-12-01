"use client";

import { useState, useTransition } from "react";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { statusOptions } from "@/lib/status-badge";
import {
  quickCreateClient,
  quickCreateEvent,
  quickCreateExpense,
  quickCreateLead,
  quickCreateNote,
  quickCreatePayment,
  quickCreateProject,
  quickCreateTask,
} from "./actions";
import type {
  CreateEntity,
  PaletteOptions,
  QuickCreateResult,
} from "./types";

const PAYMENT_METHODS = statusOptions("paymentMethod");

const TITLES: Record<CreateEntity, string> = {
  task: "Nuovo task",
  note: "Nuova nota",
  client: "Nuovo cliente",
  lead: "Nuovo lead",
  project: "Nuovo progetto",
  event: "Nuovo evento",
  expense: "Nuova spesa",
  payment: "Nuovo incasso",
};

/** "YYYY-MM-DDTHH:mm" in ora locale per gli input datetime-local. */
function toLocalInput(date: Date): string {
  const off = date.getTimezoneOffset();
  return new Date(date.getTime() - off * 60000).toISOString().slice(0, 16);
}

function initialValues(
  entity: CreateEntity,
  arg: string,
): Record<string, string> {
  switch (entity) {
    case "task":
      return { title: arg };
    case "note":
      return { content: arg };
    case "client":
    case "lead":
      return { name: arg };
    case "project":
      return { name: arg, clientId: "" };
    case "event": {
      const now = new Date();
      const end = new Date(now.getTime() + 60 * 60 * 1000);
      return {
        title: arg,
        startAt: toLocalInput(now),
        endAt: toLocalInput(end),
        clientId: "",
      };
    }
    case "expense":
      return { description: arg, amount: "" };
    case "payment":
      return { clientId: "", amount: "", method: "bank_transfer" };
  }
}

/** Entità in cui un campo obbligatorio dipende dalle opzioni (select cliente). */
function requiresOptionsToSubmit(entity: CreateEntity): boolean {
  return entity === "project" || entity === "payment";
}

export function QuickCreateForm({
  entity,
  arg,
  options,
  onDone,
  onCancel,
}: {
  entity: CreateEntity;
  arg: string;
  options: PaletteOptions | null;
  onDone: (result: Extract<QuickCreateResult, { ok: true }>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    initialValues(entity, arg),
  );
  const [pending, startTransition] = useTransition();

  const set = (k: string, v: string) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      let result: QuickCreateResult;
      switch (entity) {
        case "task":
          result = await quickCreateTask({
            title: values.title ?? "",
            projectId: values.projectId || undefined,
            assignedToId: values.assignedToId || undefined,
            dueDate: values.dueDate || undefined,
          });
          break;
        case "note":
          result = await quickCreateNote({
            content: values.content ?? "",
            clientId: values.clientId || undefined,
          });
          break;
        case "client":
          result = await quickCreateClient({
            name: values.name ?? "",
            primaryEmail: values.primaryEmail || undefined,
            phone: values.phone || undefined,
          });
          break;
        case "lead":
          result = await quickCreateLead({
            name: values.name ?? "",
            companyName: values.companyName || undefined,
            email: values.email || undefined,
          });
          break;
        case "project":
          result = await quickCreateProject({
            name: values.name ?? "",
            clientId: values.clientId ?? "",
          });
          break;
        case "event":
          result = await quickCreateEvent({
            title: values.title ?? "",
            startAt: values.startAt ?? "",
            endAt: values.endAt ?? "",
            clientId: values.clientId || undefined,
          });
          break;
        case "expense":
          result = await quickCreateExpense({
            description: values.description ?? "",
            amount: values.amount ?? "",
            categoryId: values.categoryId || undefined,
            expenseDate: values.expenseDate || undefined,
            supplierName: values.supplierName || undefined,
          });
          break;
        case "payment":
          result = await quickCreatePayment({
            clientId: values.clientId ?? "",
            amount: values.amount ?? "",
            method: values.method || undefined,
            paymentDate: values.paymentDate || undefined,
          });
          break;
      }
      if (result.ok) {
        toast.success(`${TITLES[entity]} creato`);
        onDone(result);
      } else {
        toast.error(result.error);
      }
    });
  }

  const submitDisabled = pending || (options === null && requiresOptionsToSubmit(entity));

  return (
    <form onSubmit={submit} className="p-3">
      <div className="mb-3 flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onCancel}
          aria-label="Indietro"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <span className="text-sm font-medium">{TITLES[entity]}</span>
      </div>

      <div className="space-y-3">
        <Fields entity={entity} values={values} set={set} options={options} />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Annulla
          </Button>
          <Button type="submit" disabled={submitDisabled}>
            {pending ? "Creazione…" : "Crea"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function Fields({
  entity,
  values,
  set,
  options,
}: {
  entity: CreateEntity;
  values: Record<string, string>;
  set: (k: string, v: string) => void;
  options: PaletteOptions | null;
}) {
  const loadingSelect = (
    <Select disabled>
      <SelectTrigger className="w-full">
        <SelectValue placeholder="Caricamento…" />
      </SelectTrigger>
      <SelectContent />
    </Select>
  );

  const clientSelect = (key: string, required = false) => {
    if (options === null) return loadingSelect;
    const emptyLabel = required ? "Seleziona cliente…" : "Nessuno";
    return (
      <Combobox
        value={values[key] ?? ""}
        onValueChange={(value) => set(key, value)}
        options={[
          { value: "", label: emptyLabel },
          ...options.clients.map((c) => ({ value: c.id, label: c.name })),
        ]}
        placeholder={emptyLabel}
        searchPlaceholder="Cerca cliente…"
        className="w-full"
      />
    );
  };

  switch (entity) {
    case "task":
      return (
        <>
          <Field label="Titolo *">
            <Input
              value={values.title ?? ""}
              onChange={(e) => set("title", e.target.value)}
              required
            />
          </Field>
          {options !== null && options.projects.length > 0 ? (
            <Field label="Progetto">
              <Combobox
                value={values.projectId ?? ""}
                onValueChange={(value) => set("projectId", value)}
                options={[
                  { value: "", label: "Nessuno" },
                  ...options.projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
                placeholder="Nessuno"
                searchPlaceholder="Cerca progetto…"
                className="w-full"
              />
            </Field>
          ) : null}
          {options !== null && options.users.length > 0 ? (
            <Field label="Assegnatario">
              <Combobox
                value={values.assignedToId ?? ""}
                onValueChange={(value) => set("assignedToId", value)}
                options={[
                  { value: "", label: "Nessuno" },
                  ...options.users.map((u) => ({ value: u.id, label: u.name })),
                ]}
                placeholder="Nessuno"
                searchPlaceholder="Cerca utente…"
                className="w-full"
              />
            </Field>
          ) : null}
          <Field label="Scadenza">
            <Input
              type="date"
              value={values.dueDate ?? ""}
              onChange={(e) => set("dueDate", e.target.value)}
            />
          </Field>
        </>
      );
    case "note":
      return (
        <>
          <Field label="Contenuto *">
            <Textarea
              value={values.content ?? ""}
              onChange={(e) => set("content", e.target.value)}
              rows={4}
              required
            />
          </Field>
          <Field label="Cliente">{clientSelect("clientId")}</Field>
        </>
      );
    case "client":
      return (
        <>
          <Field label="Nome *">
            <Input
              value={values.name ?? ""}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={values.primaryEmail ?? ""}
              onChange={(e) => set("primaryEmail", e.target.value)}
            />
          </Field>
          <Field label="Telefono">
            <Input
              value={values.phone ?? ""}
              onChange={(e) => set("phone", e.target.value)}
            />
          </Field>
        </>
      );
    case "lead":
      return (
        <>
          <Field label="Nome *">
            <Input
              value={values.name ?? ""}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </Field>
          <Field label="Azienda">
            <Input
              value={values.companyName ?? ""}
              onChange={(e) => set("companyName", e.target.value)}
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={values.email ?? ""}
              onChange={(e) => set("email", e.target.value)}
            />
          </Field>
        </>
      );
    case "project":
      return (
        <>
          <Field label="Nome *">
            <Input
              value={values.name ?? ""}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </Field>
          <Field label="Cliente *">{clientSelect("clientId", true)}</Field>
        </>
      );
    case "event":
      return (
        <>
          <Field label="Titolo *">
            <Input
              value={values.title ?? ""}
              onChange={(e) => set("title", e.target.value)}
              required
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Inizio *">
              <Input
                type="datetime-local"
                value={values.startAt ?? ""}
                onChange={(e) => set("startAt", e.target.value)}
                required
              />
            </Field>
            <Field label="Fine *">
              <Input
                type="datetime-local"
                value={values.endAt ?? ""}
                onChange={(e) => set("endAt", e.target.value)}
                required
              />
            </Field>
          </div>
          <Field label="Cliente">{clientSelect("clientId")}</Field>
        </>
      );
    case "expense":
      return (
        <>
          <Field label="Descrizione *">
            <Input
              value={values.description ?? ""}
              onChange={(e) => set("description", e.target.value)}
              required
            />
          </Field>
          <Field label="Importo *">
            <Input
              type="number"
              step="0.01"
              min="0"
              value={values.amount ?? ""}
              onChange={(e) => set("amount", e.target.value)}
              required
            />
          </Field>
          {options !== null && options.expenseCategories.length > 0 ? (
            <Field label="Categoria">
              <Select
                value={values.categoryId ?? ""}
                onValueChange={(value) => set("categoryId", value)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Nessuna" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Nessuna</SelectItem>
                  {options.expenseCategories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <Field label="Data">
            <Input
              type="date"
              value={values.expenseDate ?? ""}
              onChange={(e) => set("expenseDate", e.target.value)}
            />
          </Field>
          <Field label="Fornitore">
            <Input
              value={values.supplierName ?? ""}
              onChange={(e) => set("supplierName", e.target.value)}
            />
          </Field>
        </>
      );
    case "payment":
      return (
        <>
          <Field label="Cliente *">{clientSelect("clientId", true)}</Field>
          <Field label="Importo *">
            <Input
              type="number"
              step="0.01"
              min="0"
              value={values.amount ?? ""}
              onChange={(e) => set("amount", e.target.value)}
              required
            />
          </Field>
          <Field label="Metodo">
            <Select
              value={values.method ?? "bank_transfer"}
              onValueChange={(value) => set("method", value)}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Data">
            <Input
              type="date"
              value={values.paymentDate ?? ""}
              onChange={(e) => set("paymentDate", e.target.value)}
            />
          </Field>
        </>
      );
  }
}
