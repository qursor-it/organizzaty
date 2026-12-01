"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="outline"
      className="w-full sm:w-auto"
      disabled={pending}
    >
      {pending ? "Caricamento…" : label}
    </Button>
  );
}

/**
 * Form di upload file riusabile e adattabile. Layout responsive (colonna su
 * mobile, riga da `sm` in su) con input file stilizzato e stato di invio.
 *
 * Adattabile via props: server action, campi nascosti, nome del campo file,
 * etichetta del bottone, `accept`/`multiple`. Usato per gli allegati ma
 * pensato per qualsiasi area di upload futura (progetti, task, ecc.).
 */
export function FileUploadForm({
  action,
  hiddenFields = {},
  name = "file",
  label = "Carica",
  accept,
  multiple = false,
  className,
}: {
  action: (formData: FormData) => void | Promise<void>;
  hiddenFields?: Record<string, string>;
  name?: string;
  label?: string;
  accept?: string;
  multiple?: boolean;
  className?: string;
}) {
  return (
    <form
      action={action}
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-dashed p-3 sm:flex-row sm:items-center",
        className,
      )}
    >
      {Object.entries(hiddenFields).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <input
        type="file"
        name={name}
        accept={accept}
        multiple={multiple}
        required
        className="min-w-0 flex-1 text-sm text-muted-foreground file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-secondary-foreground hover:file:bg-secondary/80"
      />
      <SubmitButton label={label} />
    </form>
  );
}
