import { Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CurrentUser } from "@/lib/auth";
import { getTagsForEntity } from "@/modules/tags/tag.service";
import { ConfirmDeleteButton } from "../../_components/confirm-delete-button";
import { ToastForm } from "../../_components/toast-form";
import { addTagToClientAction, removeTagFromClientAction } from "../actions";
import { SectionCard } from "../../_components/section-card";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Card «Tag»: etichette assegnate al cliente. */
export async function ClientTagsCard({
  actor,
  clientId,
  manage,
}: {
  actor: CurrentUser;
  clientId: string;
  manage: boolean;
}) {
  const tags = await getTagsForEntity(actor, "client", clientId);

  return (
    <SectionCard
      id="tag"
      title="Tag"
      icon={Tag}
      count={tags.length}
      contentClassName="space-y-3"
    >
      {tags.length === 0 ? (
        <EmptyState title="Nessun tag" />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 rounded-full bg-muted py-1 pl-2.5 pr-1.5 text-xs font-medium text-muted-foreground"
            >
              {t.name}
              {manage ? (
                <ConfirmDeleteButton
                  id={t.id}
                  action={removeTagFromClientAction.bind(null, clientId)}
                  title={`Rimuovere il tag «${t.name}»?`}
                  description="Il tag verrà rimosso da questo cliente."
                  success="Tag rimosso"
                  trigger={
                    <button
                      type="button"
                      aria-label={`Rimuovi il tag ${t.name}`}
                      className="leading-none text-muted-foreground/70 hover:text-destructive"
                    >
                      ×
                    </button>
                  }
                />
              ) : null}
            </span>
          ))}
        </div>
      )}
      {manage ? (
        <ToastForm
          action={addTagToClientAction}
          success="Tag aggiunto"
          resetOnSuccess
          className="flex items-center gap-2"
        >
          <input type="hidden" name="clientId" value={clientId} />
          <Label htmlFor="tagName" className="sr-only">
            Aggiungi tag
          </Label>
          <Input
            id="tagName"
            name="tagName"
            placeholder="Aggiungi tag…"
            className="h-8 min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" size="sm">
            Aggiungi
          </Button>
        </ToastForm>
      ) : null}
    </SectionCard>
  );
}
