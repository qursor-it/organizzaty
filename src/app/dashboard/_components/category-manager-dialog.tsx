"use client";

import { useRef, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createCategoryAction,
  updateCategoryAction,
  type ExpenseState,
} from "../spese/actions";
import { useActionToast } from "./use-action-toast";
import { useActionSuccess } from "./use-action-success";

interface Category {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
}

function CategoryRow({ category }: { category: Category }) {
  const [state, action, pending] = useFormAction(
    updateCategoryAction,
    {} as ExpenseState,
  );
  useActionToast(state);

  return (
    <form
      action={action}
      className="flex flex-wrap items-end gap-2 rounded-lg border p-2"
    >
      <input type="hidden" name="id" value={category.id} />
      <div className="min-w-[140px] flex-1 space-y-1">
        <Label className="text-xs text-muted-foreground">Nome</Label>
        <Input name="name" defaultValue={category.name} required />
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Colore</Label>
        <Input
          name="color"
          type="color"
          defaultValue={category.color ?? "#888888"}
          className="h-9 w-14 p-1"
        />
      </div>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input
          type="checkbox"
          name="isActive"
          defaultChecked={category.isActive}
          className="h-4 w-4"
        />
        Attiva
      </label>
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "…" : "Salva"}
      </Button>
    </form>
  );
}

function CreateCategoryRow() {
  const [state, action, pending] = useFormAction(
    createCategoryAction,
    {} as ExpenseState,
  );
  useActionToast(state);
  const formRef = useRef<HTMLFormElement>(null);

  useActionSuccess(state, () => formRef.current?.reset());

  return (
    <form ref={formRef} action={action} className="flex flex-wrap items-end gap-2">
      <div className="min-w-[140px] flex-1 space-y-1">
        <Label htmlFor="new-cat-name" className="text-xs text-muted-foreground">
          Nuova categoria
        </Label>
        <Input id="new-cat-name" name="name" placeholder="es. Hosting" required />
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Colore</Label>
        <Input
          name="color"
          type="color"
          defaultValue="#22c55e"
          className="h-9 w-14 p-1"
        />
      </div>
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        <PlusCircle className="mr-2 h-4 w-4" />
        {pending ? "…" : "Aggiungi"}
      </Button>
    </form>
  );
}

/** Gestione categorie spese, condivisa tra la pagina Spese e Spese ricorrenti. */
export function CategoryManagerDialog({
  categories,
}: {
  categories: Category[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Tags className="mr-2 h-4 w-4" />
          Gestisci categorie
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Gestisci categorie</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="max-h-[50dvh] space-y-2 overflow-y-auto pr-1">
            {categories.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nessuna categoria. Creane una qui sotto.
              </p>
            ) : (
              categories.map((c) => <CategoryRow key={c.id} category={c} />)
            )}
          </div>
          <div className="border-t pt-3">
            <CreateCategoryRow />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
