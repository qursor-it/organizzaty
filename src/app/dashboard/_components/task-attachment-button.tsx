"use client";

import { useRef } from "react";
import { useLongTask } from "@/hooks/use-long-task";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ListTodo, Loader2, Paperclip, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * Icona "+allegato": scatena il file picker nascosto. Sotto il titolo del
 * task ha anche la voce "Crea subtask" (onCreateSubtask presente), quindi lì
 * apre un piccolo menu; nell'header della sezione Allegati c'è solo l'upload,
 * quindi il click apre il file picker direttamente, senza drop intermedio.
 */
export function TaskAttachmentButton({
  taskId,
  uploadAction,
  onCreateSubtask,
  onUploaded,
}: {
  taskId: string;
  uploadAction: (formData: FormData) => void | Promise<void>;
  onCreateSubtask?: () => void;
  /** Come `onRecorded` su TaskTimeTrackingButton: ricarica i dati del modal. */
  onUploaded?: () => void;
}) {
  const router = useRouter();
  const [uploading, startUpload] = useLongTask();
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingSubtaskFocusRef = useRef(false);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const fd = new FormData();
    fd.set("taskId", taskId);
    fd.set("file", file);
    startUpload(async () => {
      try {
        await uploadAction(fd);
        toast.success("Allegato caricato");
        onUploaded?.();
        router.refresh();
      } catch {
        toast.error("Caricamento non riuscito");
      }
    });
  }

  return (
    <>
      {onCreateSubtask ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              disabled={uploading}
              aria-label="Aggiungi allegato"
              title="Aggiungi allegato"
            >
              {uploading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => {
              if (!pendingSubtaskFocusRef.current) return;
              pendingSubtaskFocusRef.current = false;
              e.preventDefault();
              onCreateSubtask();
            }}
          >
            <DropdownMenuItem onSelect={() => inputRef.current?.click()}>
              <Paperclip className="h-4 w-4" />
              Aggiungi allegato
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { pendingSubtaskFocusRef.current = true; }}>
              <ListTodo className="h-4 w-4" />
              Crea subtask
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          aria-label="Aggiungi allegato"
          title="Aggiungi allegato"
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        className="hidden"
        onChange={handleFileChange}
      />
    </>
  );
}
