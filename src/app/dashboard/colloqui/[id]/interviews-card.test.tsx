// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InterviewView } from "@/modules/candidates/candidate.types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({
  rateInterviewAction: vi.fn(async () => ({})),
  deleteInterviewAction: vi.fn(async () => ({})),
  createInterviewAction: vi.fn(async () => ({})),
  updateInterviewAction: vi.fn(async () => ({})),
}));

import { InterviewsCard } from "./interviews-card";

function interview(over: Partial<InterviewView> = {}): InterviewView {
  return {
    id: "i1",
    candidateId: "c1",
    title: "Primo colloquio",
    scheduledAt: null,
    durationMinutes: null,
    location: null,
    status: "done",
    interviewerIds: ["attivo", "uscito", "disattivato"],
    notes: null,
    calendarEventId: null,
    createdAt: new Date(),
    ratingCount: 2,
    ratingsHidden: false,
    averageScore: 4,
    ratings: [
      { interviewId: "i1", userId: "uscito", score: 3, comment: null, updatedAt: new Date() },
      { interviewId: "i1", userId: "disattivato", score: 5, comment: null, updatedAt: new Date() },
    ],
    myRating: null,
    ...over,
  };
}

describe("InterviewsCard: nomi di chi vota e conduce", () => {
  it("un utente attivo si legge dall'elenco, uno disattivato dai nomi risolti, chi non e' piu' membro e' Ex membro", () => {
    render(
      <InterviewsCard
        candidateId="c1"
        interviews={[interview()]}
        users={[{ id: "attivo", name: "Anna Attiva" }]}
        userNames={{ disattivato: "Dario Disattivo" }}
        canWrite={false}
        canManage={false}
        canUseCalendar={false}
      />,
    );
    expect(screen.getByText(/Conducono: Anna Attiva, Ex membro, Dario Disattivo/)).toBeTruthy();
    expect(screen.getByText("Ex membro")).toBeTruthy();
    expect(screen.getByText("Dario Disattivo")).toBeTruthy();
    expect(screen.queryByText(/Utente rimosso/)).toBeNull();
  });
});
