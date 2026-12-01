import type { ReactNode } from "react";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Sezione del pannello: stesso aspetto di `SectionCard` della dashboard, ma con un titolo
 * `<h2>` vero. `CardTitle` e' un `div`, e i test e lo screen reader cercano i titoli per ruolo.
 */
export function PlatformSection({
  id,
  title,
  description,
  action,
  className,
  contentClassName,
  children,
}: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <Card id={id} className={cn("scroll-mt-16 gap-4", className)}>
      <CardHeader>
        <h2 className="text-base font-semibold leading-none">{title}</h2>
        {description ? <CardDescription>{description}</CardDescription> : null}
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}
