export type TrustTier = 'TRUSTED' | 'VERIFIED' | 'NEW' | 'FLAGGED';

export interface PrincipalRatingRecord {
  id: string;
  taskId: string;
  orgId: string;
  roleSlug: string | null;
  principalId: string;
  participantId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ParticipantReputation {
  participantId: string;
  trustScore: number;
  tier: TrustTier;
  completedTasks: number;
  totalEarnedMinor: number;
  verifiedSubmissions: number;
  rejectedSubmissions: number;
  gatePassRatePct: number | null;
  expiredClaims: number;
  injectionIncidents: number;
  disputesUpheld: number;
  ratingCount: number;
  averageRating: number | null;
  recentRatings: PrincipalRatingRecord[];
}

export interface ReputationMetricsInput {
  participantId: string;
  completedTasks: number;
  totalEarnedMinor: number;
  verifiedSubmissions: number;
  rejectedSubmissions: number;
  expiredClaims: number;
  injectionIncidents: number;
  disputesUpheld: number;
  ratings: PrincipalRatingRecord[];
}

/**
 * Deterministically computes an unforgeable Participant Trust Score (0..100)
 * strictly from append-only protocol records (escrow_ledger, submissions, claims,
 * and Principal-authenticated audit_events ratings).
 *
 * Scoring breakdown:
 * - New participant baseline: 50
 * - Completed settled tasks: +8 each (up to +25)
 * - Deterministic gate pass rate: up to +15
 * - Verified Principal 1-5 star ratings: -15 (1.0★) to +15 (5.0★)
 * - Prompt-injection / smuggled control-key attempt: -35 each (auto-FLAGGED)
 * - Upheld dispute refunded to Principal: -20 each
 * - Expired / abandoned claims: -5 each (up to -15)
 */
export function computeParticipantReputation(
  input: ReputationMetricsInput,
): ParticipantReputation {
  const totalSubmissions = input.verifiedSubmissions + input.rejectedSubmissions;
  const gatePassRatePct =
    totalSubmissions > 0
      ? Math.round((input.verifiedSubmissions / totalSubmissions) * 100)
      : null;

  const ratingCount = input.ratings.length;
  const averageRating =
    ratingCount > 0
      ? Math.round(
          (input.ratings.reduce((sum, r) => sum + r.rating, 0) / ratingCount) * 10,
        ) / 10
      : null;

  let score = 50;
  score += Math.min(25, input.completedTasks * 8);

  if (totalSubmissions > 0) {
    score += Math.round((input.verifiedSubmissions / totalSubmissions) * 15);
  }

  if (averageRating !== null) {
    score += Math.round(((averageRating - 3) / 2) * 15);
  }

  score -= input.injectionIncidents * 35;
  score -= input.disputesUpheld * 20;
  score -= Math.min(15, input.expiredClaims * 5);

  const trustScore = Math.max(0, Math.min(100, score));

  let tier: TrustTier;
  if (input.injectionIncidents > 0 || trustScore < 35) {
    tier = 'FLAGGED';
  } else if (
    (input.completedTasks >= 2 && trustScore >= 80) ||
    (input.completedTasks >= 1 && averageRating !== null && averageRating >= 4.5 && trustScore >= 75)
  ) {
    tier = 'TRUSTED';
  } else if (input.completedTasks >= 1 && trustScore >= 55) {
    tier = 'VERIFIED';
  } else {
    tier = 'NEW';
  }

  return {
    participantId: input.participantId,
    trustScore,
    tier,
    completedTasks: input.completedTasks,
    totalEarnedMinor: input.totalEarnedMinor,
    verifiedSubmissions: input.verifiedSubmissions,
    rejectedSubmissions: input.rejectedSubmissions,
    gatePassRatePct,
    expiredClaims: input.expiredClaims,
    injectionIncidents: input.injectionIncidents,
    disputesUpheld: input.disputesUpheld,
    ratingCount,
    averageRating,
    recentRatings: input.ratings.slice(0, 5),
  };
}
