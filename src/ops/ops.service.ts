import { Injectable, NotFoundException } from '@nestjs/common';
import { quizConfig } from '../config/quiz.config.js';
import { PrismaService } from '../db/prisma.service.js';
import { MAX_POINTS } from '../domain/scoring.js';
import type { AttemptStatus, Category } from '../generated/prisma/enums.js';

export interface FrontDeskRow {
  guestRef: string;
  attemptNumber: number;
  status: AttemptStatus;
  /** Null while the attempt is pending. */
  percentage: number | null;
  passed: boolean | null;
  /** Categories with a question scored below 4, highest risk first. */
  missedCategories: Category[];
  submittedAt: Date | null;
}

export interface MostMissedRow {
  questionId: number;
  text: string;
  category: Category;
  timesAnswered: number;
  /** Scored below 4: partial credit and unanswered count as missed. */
  timesMissed: number;
  missRate: number;
  averageScore: number;
  guests: number;
  guestsWhoMissed: number;
}

/** Read-only reports for staff. "Missed" means a score below 4. */
@Injectable()
export class OpsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Each guest's latest attempt: the front desk follows up on the missed categories. */
  async frontDesk(buildingId: number): Promise<FrontDeskRow[]> {
    await this.ensureBuilding(buildingId);
    const rows = await this.prisma.$queryRaw<
      {
        guest_ref: string;
        attempt_number: number;
        status: AttemptStatus;
        final_score: number | null;
        passed: boolean | null;
        submitted_at: Date | null;
        missed_categories: Category[] | null;
      }[]
    >`
      SELECT latest.guest_ref, latest.attempt_number, latest.status::text AS status,
             latest.final_score, latest.passed, latest.submitted_at,
             missed.categories AS missed_categories
      FROM (
        SELECT DISTINCT ON (guest_ref)
               id, guest_ref, attempt_number, status, final_score, passed, submitted_at
        FROM attempts
        WHERE building_id = ${buildingId}
        ORDER BY guest_ref, attempt_number DESC
      ) latest
      LEFT JOIN LATERAL (
        SELECT array_agg(DISTINCT q.category::text) AS categories
        FROM answers ans
        JOIN questions q ON q.id = ans.question_id
        WHERE ans.attempt_id = latest.id AND ans.score < ${MAX_POINTS}
      ) missed ON true
      ORDER BY latest.guest_ref`;
    const risk = quizConfig.categoryRisk;
    return rows.map((row) => ({
      guestRef: row.guest_ref,
      attemptNumber: row.attempt_number,
      status: row.status,
      percentage:
        row.final_score === null ? null : (row.final_score / MAX_POINTS) * 100,
      passed: row.passed,
      missedCategories: (row.missed_categories ?? []).sort(
        (a, b) => risk[b] - risk[a] || a.localeCompare(b),
      ),
      submittedAt: row.submitted_at,
    }));
  }

  /**
   * Per question, worst miss rate first. First attempts only by default:
   * retakes repeat missed questions and would inflate their counts.
   */
  async mostMissed(
    buildingId: number,
    includeRetakes: boolean,
  ): Promise<MostMissedRow[]> {
    await this.ensureBuilding(buildingId);
    const rows = await this.prisma.$queryRaw<
      {
        question_id: number;
        text: string;
        category: Category;
        times_answered: number;
        times_missed: number;
        average_score: number;
        guests: number;
        guests_who_missed: number;
      }[]
    >`
      SELECT q.id AS question_id, q.text, q.category::text AS category,
             COUNT(*)::int AS times_answered,
             (COUNT(*) FILTER (WHERE ans.score < ${MAX_POINTS}))::int AS times_missed,
             AVG(ans.score)::float8 AS average_score,
             COUNT(DISTINCT a.guest_ref)::int AS guests,
             (COUNT(DISTINCT a.guest_ref) FILTER (WHERE ans.score < ${MAX_POINTS}))::int
               AS guests_who_missed
      FROM answers ans
      JOIN attempts a ON a.id = ans.attempt_id
      JOIN questions q ON q.id = ans.question_id
      WHERE a.building_id = ${buildingId}
        AND (${includeRetakes}::boolean OR a.attempt_number = 1)
      GROUP BY q.id
      ORDER BY (COUNT(*) FILTER (WHERE ans.score < ${MAX_POINTS}))::float8 / COUNT(*) DESC,
               times_missed DESC, q.id`;
    return rows.map((row) => ({
      questionId: row.question_id,
      text: row.text,
      category: row.category,
      timesAnswered: row.times_answered,
      timesMissed: row.times_missed,
      missRate: row.times_missed / row.times_answered,
      averageScore: row.average_score,
      guests: row.guests,
      guestsWhoMissed: row.guests_who_missed,
    }));
  }

  private async ensureBuilding(buildingId: number): Promise<void> {
    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
    });
    if (!building)
      throw new NotFoundException(`building ${buildingId} not found`);
  }
}
