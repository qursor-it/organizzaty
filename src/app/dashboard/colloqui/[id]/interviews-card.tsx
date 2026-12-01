"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, MessagesSquare, Pencil, PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatRome } from "@/lib/datetime";
import { StatusBadge } from "@/lib/status-badge";
import { displayUserName } from "@/lib/user-name";
import type { InterviewView } from "@/modules/candidates/candidate.types";
import { ConfirmDeleteButton } from "../../_components/confirm-delete-button";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { deleteInterviewAction } from "../actions";
import { InterviewDialog, type UserOption } from "./interview-dialog";
import { RatingForm, Stars } from "./rating-form";

const ORDINALI = ["Primo", "Secondo", "Terzo", "Quarto", "Quinto"];

function whenLabel(i: InterviewView): string | null {
  if (!i.scheduledAt) return null;
  const date = formatRome(i.scheduledAt, {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return i.durationMinutes ? `${date} · ${i.durationMinutes} min` : date;
}

function Ratings({ interview, nameOf }: { interview: InterviewView; nameOf: (id: string) => string }) {
  if (interview.ratingsHidden) {
    return (
      <p className="text-sm text-muted-foreground">
        {interview.ratingCount === 1 ? "1 voto" : `${interview.ratingCount} voti`} dei colleghi: li vedi dopo aver
        dato il tuo.
      </p>
    );
  }
  if (interview.ratings.length === 0) {
    return <p className="text-sm text-muted-foreground">Ancora nessun voto.</p>;
  }
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-medium">
        Media {interview.averageScore?.toLocaleString("it-IT")}
        <Stars score={Math.round(interview.averageScore ?? 0)} />
        <span className="font-normal text-muted-foreground">
          · {interview.ratingCount === 1 ? "1 voto" : `${interview.ratingCount} voti`}
        </span>
      </p>
      <ul className="space-y-1.5">
        {interview.ratings.map((r) => (
          <li key={r.userId} className="text-sm">
            <span className="flex items-center gap-2">
              <span className="font-medium">{nameOf(r.userId)}</span>
              <Stars score={r.score} />
            </span>
            {r.comment ? <span className="block whitespace-pre-wrap text-muted-foreground">{r.comment}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function InterviewItem({
  interview,
  candidateId,
  users,
  nameOf,
  canWrite,
  canManage,
  canUseCalendar,
}: {
  interview: InterviewView;
  candidateId: string;
  users: UserOption[];
  nameOf: (id: string) => string;
  canWrite: boolean;
  canManage: boolean;
  canUseCalendar: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const when = whenLabel(interview);
  const canRate = canWrite && interview.status !== "cancelled";

  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {interview.title}
            <StatusBadge kind="interview" value={interview.status} />
          </p>
          <p className="text-sm text-muted-foreground">
            {when ?? "Data da fissare"}
            {interview.location ? ` · ${interview.location}` : ""}
          </p>
          {interview.interviewerIds.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              Conducono: {interview.interviewerIds.map(nameOf).join(", ")}
            </p>
          ) : null}
          {interview.calendarEventId ? (
            <Link
              href={`/dashboard/calendario?event=${interview.calendarEventId}`}
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
            >
              <CalendarDays className="size-3.5" aria-hidden />
              In calendario
            </Link>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canWrite ? (
            <Button variant="ghost" size="icon-sm" aria-label={`Modifica: ${interview.title}`} onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" />
            </Button>
          ) : null}
          {canManage ? (
            <ConfirmDeleteButton
              id={interview.id}
              action={deleteInterviewAction}
              iconOnly
              title="Eliminare il colloquio?"
              description="Il colloquio sparisce dalla scheda con i suoi voti. L'evento di calendario, se c'è, resta."
              success="Colloquio eliminato"
            />
          ) : null}
        </div>
      </div>

      {interview.notes ? <p className="whitespace-pre-wrap text-sm">{interview.notes}</p> : null}

      <div className="space-y-3 border-t pt-3">
        <Ratings interview={interview} nameOf={nameOf} />
        {canRate ? <RatingForm interviewId={interview.id} myRating={interview.myRating} /> : null}
      </div>

      {editing ? (
        <InterviewDialog
          open={editing}
          onOpenChange={setEditing}
          candidateId={candidateId}
          interview={interview}
          users={users}
          canUseCalendar={canUseCalendar}
          defaultTitle={interview.title}
        />
      ) : null}
    </li>
  );
}

export function InterviewsCard({
  candidateId,
  interviews,
  users,
  userNames,
  canWrite,
  canManage,
  canUseCalendar,
}: {
  candidateId: string;
  interviews: InterviewView[];
  users: UserOption[];
  /** Nomi di chi vota o conduce (membri attivi o no), da `resolveUserNames`. */
  userNames: Record<string, string>;
  canWrite: boolean;
  canManage: boolean;
  canUseCalendar: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const nameOf = (id: string) => displayUserName(names.get(id) ?? userNames[id]);
  const nextTitle = `${ORDINALI[interviews.length] ?? `${interviews.length + 1}°`} colloquio`;

  return (
    <SectionCard
      id="colloqui"
      title="Colloqui"
      icon={MessagesSquare}
      count={interviews.length}
      contentClassName="space-y-4"
      action={
        canWrite ? (
          <Button writes size="sm" variant="outline" onClick={() => setCreating(true)}>
            <PlusCircle className="mr-1.5 h-4 w-4" />
            Nuovo colloquio
          </Button>
        ) : undefined
      }
    >
      {interviews.length === 0 ? (
        <EmptyState title="Nessun colloquio" />
      ) : (
        <ul className="space-y-3">
          {interviews.map((i) => (
            <InterviewItem
              key={i.id}
              interview={i}
              candidateId={candidateId}
              users={users}
              nameOf={nameOf}
              canWrite={canWrite}
              canManage={canManage}
              canUseCalendar={canUseCalendar}
            />
          ))}
        </ul>
      )}
      {creating ? (
        <InterviewDialog
          open={creating}
          onOpenChange={setCreating}
          candidateId={candidateId}
          users={users}
          canUseCalendar={canUseCalendar}
          defaultTitle={nextTitle}
        />
      ) : null}
    </SectionCard>
  );
}
