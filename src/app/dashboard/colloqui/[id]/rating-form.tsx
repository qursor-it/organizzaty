"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { RatingRow } from "@/modules/candidates/candidate.types";
import { useActionToast } from "../../_components/use-action-toast";
import { rateInterviewAction, type CandidateFormState } from "../actions";

const SCORES = [1, 2, 3, 4, 5] as const;

/** Stelle in sola lettura. */
export function Stars({ score, className }: { score: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} role="img" aria-label={`${score} su 5`}>
      {SCORES.map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn("size-3.5", n <= score ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")}
        />
      ))}
    </span>
  );
}

/** Il voto dell'utente su un colloquio: 1-5 stelle più un commento facoltativo. */
export function RatingForm({ interviewId, myRating }: { interviewId: string; myRating: RatingRow | null }) {
  const [score, setScore] = useState(myRating?.score ?? 0);
  const [state, action, pending] = useFormAction(rateInterviewAction, {} as CandidateFormState);
  useActionToast(state, undefined, { errors: false });

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="interviewId" value={interviewId} />
      <input type="hidden" name="score" value={score || ""} />
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{myRating ? "Il tuo voto" : "Vota"}</span>
        <div className="flex items-center" role="group" aria-label="Voto da 1 a 5">
          {SCORES.map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${n} su 5`}
              aria-pressed={score === n}
              onClick={() => setScore(n)}
              className="rounded p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <Star
                aria-hidden
                className={cn(
                  "size-5 transition-colors",
                  n <= score ? "fill-amber-400 text-amber-400" : "text-muted-foreground/50 hover:text-amber-400",
                )}
              />
            </button>
          ))}
        </div>
      </div>
      <Textarea
        name="comment"
        rows={2}
        placeholder="Commento (facoltativo)"
        defaultValue={myRating?.comment ?? ""}
        aria-label="Commento al voto"
      />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || score === 0}>
          {pending ? "Salvataggio…" : myRating ? "Aggiorna voto" : "Salva voto"}
        </Button>
        {state.error ? (
          <span className="text-sm text-destructive" role="alert">
            {state.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
