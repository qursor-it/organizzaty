"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Info, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { formatRome } from "@/lib/datetime";
import { formatEur } from "@/lib/format";
import type { ProjectData } from "@/modules/projects/project.types";
import { InfoRow, SectionCard } from "../../_components/section-card";
import { ProjectForm } from "../project-form";
import { setProjectQuoteAction } from "./actions";
import { PROJECT_EDIT_OPEN } from "./project-events";

const DATE: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };

export interface QuoteOption {
  id: string;
  number: string;
  title: string | null;
}

/**
 * Card «Dettagli» del rail: i dati del progetto in sola lettura, modifica in un
 * modal (matita qui o «Modifica dati» nel kebab dell'header). Nel modal il
 * form non ha nome e stato, che si cambiano dall'header.
 *
 * Il preventivo di riferimento si sceglie qui, tra i preventivi del cliente;
 * senza lettura dei preventivi (`quotes` null) la riga non c'è.
 */
export function ProjectDetailsCard({
  project,
  descriptionText,
  clients,
  manage,
  showBudget,
  quotes,
}: {
  project: ProjectData;
  /** Descrizione già ridotta a testo semplice lato server. */
  descriptionText: string;
  clients: { id: string; name: string }[];
  manage: boolean;
  /** Il budget è un dato economico: segue la lettura delle fatture. */
  showBudget: boolean;
  quotes: QuoteOption[] | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [quoteId, setQuoteId] = useState(project.quoteId ?? "");
  const [savingQuote, startSavingQuote] = useTransition();

  useEffect(() => setQuoteId(project.quoteId ?? ""), [project.quoteId]);

  // «Modifica dati» dal kebab dell'header (v. project-events.ts).
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(PROJECT_EDIT_OPEN, onOpen);
    return () => window.removeEventListener(PROJECT_EDIT_OPEN, onOpen);
  }, []);

  function changeQuote(next: string) {
    const prev = quoteId;
    setQuoteId(next);
    startSavingQuote(async () => {
      const res = await setProjectQuoteAction(project.id, next);
      if (res.ok) {
        toast.success(next ? "Preventivo di riferimento collegato" : "Preventivo di riferimento tolto");
        router.refresh();
      } else {
        setQuoteId(prev);
        toast.error(res.error);
      }
    });
  }

  const reference = quotes?.find((q) => q.id === quoteId) ?? null;

  return (
    <>
      <SectionCard
        id="dettagli"
        title="Dettagli"
        icon={Info}
        contentClassName="space-y-3"
        action={
          manage ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Modifica dati progetto"
              onClick={() => setOpen(true)}
            >
              <Pencil className="size-4" />
            </Button>
          ) : undefined
        }
      >
        {descriptionText ? (
          <div className="text-sm">
            <p className={expanded ? "whitespace-pre-line" : "line-clamp-4 whitespace-pre-line"}>
              {descriptionText}
            </p>
            {descriptionText.length > 240 || descriptionText.split("\n").length > 4 ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="mt-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {expanded ? "Mostra meno" : "Mostra tutto"}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="divide-y">
          <InfoRow
            label="Inizio"
            value={project.startDate ? formatRome(project.startDate, DATE) : null}
            tabular
          />
          <InfoRow
            label="Fine"
            value={project.endDate ? formatRome(project.endDate, DATE) : null}
            tabular
          />
          <InfoRow
            label="Ore stimate"
            value={project.estimatedHours ? `${project.estimatedHours} h` : null}
            tabular
          />
          {showBudget ? (
            <InfoRow
              label="Budget"
              value={project.budgetAmount ? formatEur(project.budgetAmount) : null}
              tabular
            />
          ) : null}
          {quotes ? (
            <InfoRow
              label="Preventivo"
              value={
                manage ? (
                  <Combobox
                    aria-label="Preventivo di riferimento"
                    value={quoteId}
                    onValueChange={changeQuote}
                    disabled={savingQuote}
                    options={[
                      { value: "", label: "Nessuno" },
                      ...quotes.map((q) => ({
                        value: q.id,
                        label: q.title ? `${q.number} · ${q.title}` : q.number,
                      })),
                    ]}
                    placeholder="Nessuno"
                    searchPlaceholder="Cerca preventivo…"
                    className="h-8 w-full"
                  />
                ) : reference ? (
                  <Link
                    href={`/dashboard/preventivi/${reference.id}`}
                    className="font-mono text-primary hover:underline"
                  >
                    {reference.number}
                  </Link>
                ) : null
              }
            />
          ) : null}
          <InfoRow label="Creato il" value={formatRome(project.createdAt, DATE)} tabular />
        </div>
      </SectionCard>

      {manage ? (
        <ResponsiveModal
          open={open}
          onOpenChange={setOpen}
          title="Modifica dati progetto"
          description="Cliente, date, ore stimate, budget e descrizione. Nome e stato si cambiano dall'intestazione."
          className="sm:max-w-2xl"
          footer={undefined}
        >
          <ProjectForm
            mode="edit"
            project={project}
            clients={clients}
            omitHeaderFields
            onSaved={() => setOpen(false)}
          />
        </ResponsiveModal>
      ) : null}
    </>
  );
}
