import type { LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";

interface PagePlaceholderProps {
  title: string;
  description: string;
  icon: LucideIcon;
  features?: string[];
}

export function PagePlaceholder({ title, description, icon: Icon, features }: PagePlaceholderProps) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
            <Icon className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
      </div>

      {features && features.length > 0 && (
        <div className="rounded-lg border border-dashed p-6">
          <p className="mb-3 text-sm font-medium text-muted-foreground">Funzionalità previste in V1:</p>
          <div className="flex flex-wrap gap-2">
            {features.map((f) => (
              <Badge key={f} variant="secondary">
                {f}
              </Badge>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-lg border border-dashed bg-muted/30 p-12 text-center">
        <Icon className="mx-auto mb-3 h-12 w-12 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">Modulo in sviluppo</p>
      </div>
    </div>
  );
}
