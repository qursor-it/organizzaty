import type { z } from "zod";
import type { CallProposalStatus } from "@/generated/prisma/client";
import type {
  createProposalSchema,
  listProposalsQuerySchema,
} from "./call-proposal.schema";

export type CreateProposalInput = z.infer<typeof createProposalSchema>;
export type ListProposalsQuery = z.infer<typeof listProposalsQuerySchema>;

export interface SlotWithVotes {
  id: string;
  startAt: Date;
  endAt: Date;
  voterUserIds: string[];
}

export interface CallProposalData {
  id: string;
  title: string;
  description: string | null;
  clientId: string | null;
  status: CallProposalStatus;
  invitedUserIds: string[];
  externalGuestEmails: string[];
  publicToken: string | null;
  externalSelectedSlotIds: string[];
  externalDeclinedAt: Date | null;
  confirmedSlotId: string | null;
  confirmedEventId: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CallProposalWithSlots extends CallProposalData {
  slots: SlotWithVotes[];
}

export interface PaginatedProposals {
  items: CallProposalWithSlots[];
  total: number;
  page: number;
  pageSize: number;
}

/** Shape esposta sul link pubblico: niente voti interni, invitedUserIds o createdById. */
export interface PublicCallProposal {
  id: string;
  title: string;
  description: string | null;
  status: CallProposalStatus;
  /** Ancora aperta ma con tutti gli orari candidati ormai passati. */
  expired: boolean;
  externalSelectedSlotIds: string[];
  externalDeclinedAt: Date | null;
  confirmedSlotId: string | null;
  slots: { id: string; startAt: Date; endAt: Date }[];
}
