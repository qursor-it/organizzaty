"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { listClientOptions } from "@/modules/clients/client.service";
import { createLead } from "@/modules/leads/lead.service";
import {
  createProject,
  listProjectOptions,
} from "@/modules/projects/project.service";
import { createTask } from "@/modules/tasks/task.service";
import { createNote } from "@/modules/notes/note.service";
import { createEvent } from "@/modules/calendar/calendar.service";
import { canReadExpenses } from "@/modules/expenses/expense.permissions";
import {
  createExpense,
  listCategories,
} from "@/modules/expenses/expense.service";
import { createPayment } from "@/modules/payments/payment.service";
import { createClient } from "@/modules/clients/client.service";
import { canReadMoney } from "@/modules/money/money.permissions";
import { listAccounts } from "@/modules/money/money.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers } from "@/modules/users/user.service";
import { searchAll, type SearchResults } from "@/modules/search/search.service";
import type { PaletteOptions, QuickCreateResult } from "./types";

// --- Ricerca globale (modalità testo) ---

export async function paletteSearch(
  query: string,
  limit = 5,
): Promise<
  { ok: true; results: SearchResults } | { ok: false; error: string }
> {
  try {
    const actor = await requireUser();
    const results = await searchAll(actor, query, limit);
    return { ok: true, results };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

// --- Opzioni per i form inline (lazy) ---

export async function paletteOptions(): Promise<
  { ok: true; options: PaletteOptions } | { ok: false; error: string }
> {
  try {
    const actor = await requireUser();

    const [clients, projects, users, accounts, categories] =
      await Promise.all([
        listClientOptions(actor),
        listProjectOptions(actor),
        canListUsers(actor) ? listUsers(actor) : Promise.resolve([]),
        canReadMoney(actor) ? listAccounts(actor) : Promise.resolve([]),
        canReadExpenses(actor) ? listCategories(actor) : Promise.resolve([]),
      ]);

    return {
      ok: true,
      options: {
        clients,
        projects: projects.map((p) => ({ id: p.id, name: p.name })),
        users: users.map((u) => ({ id: u.id, name: u.name })),
        accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
        expenseCategories: categories.map((c) => ({ id: c.id, name: c.name })),
      },
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

// --- Quick-create ---

export async function quickCreateTask(input: {
  title: string;
  clientId?: string;
  projectId?: string;
  assignedToId?: string;
  dueDate?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const task = await createTask(actor, input);
    return { ok: true, id: task.id, href: "/dashboard/task", label: task.title };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateNote(input: {
  content: string;
  title?: string;
  clientId?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const note = await createNote(actor, input);
    return {
      ok: true,
      id: note.id,
      href: "/dashboard/note",
      label: note.title ?? "Nota",
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateClient(input: {
  name: string;
  primaryEmail?: string;
  phone?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const client = await createClient(actor, input);
    return {
      ok: true,
      id: client.id,
      href: `/dashboard/clienti/${client.id}`,
      label: client.name,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateLead(input: {
  name: string;
  companyName?: string;
  email?: string;
  phone?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const lead = await createLead(actor, input);
    return {
      ok: true,
      id: lead.id,
      href: `/dashboard/lead/${lead.id}`,
      label: lead.name,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateProject(input: {
  name: string;
  clientId: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const project = await createProject(actor, input);
    return {
      ok: true,
      id: project.id,
      href: `/dashboard/progetti/${project.id}`,
      label: project.name,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateEvent(input: {
  title: string;
  startAt: string;
  endAt: string;
  clientId?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const event = await createEvent(actor, input);
    return {
      ok: true,
      id: event.id,
      href: "/dashboard/calendario",
      label: event.title,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreateExpense(input: {
  description: string;
  amount: string | number;
  categoryId?: string;
  expenseDate?: string;
  supplierName?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const expense = await createExpense(actor, input);
    return {
      ok: true,
      id: expense.id,
      href: "/dashboard/spese",
      label: expense.description,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function quickCreatePayment(input: {
  clientId: string;
  amount: string | number;
  method?: string;
  paymentDate?: string;
}): Promise<QuickCreateResult> {
  try {
    const actor = await requireUser();
    const payment = await createPayment(actor, input);
    return {
      ok: true,
      id: payment.id,
      href: "/dashboard/pagamenti",
      label: "Incasso",
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
