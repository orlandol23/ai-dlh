import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { modules, progressRecords, reviewCards, type QuizQuestion } from '../db/schema.js';
import { scheduleReview } from './review-schedule.js';

const PASS_SCORE = 70;
/** A short session is one that gets done. The rest waits for the next one. */
const SESSION_SIZE = 10;

export interface ReviewQuestion {
  moduleId: number;
  questionIndex: number;
  moduleTitle: string;
  question: string;
  options: string[];
}

export interface ReviewQueue {
  /** How many questions are due, which can be more than this session holds. */
  dueCount: number;
  /** When the next question that is not due yet comes back. */
  nextDueAt: Date | null;
  /** The due questions, oldest first; with none due, the ones that come next. */
  questions: ReviewQuestion[];
}

interface QueueRow extends Record<string, unknown> {
  module_id: number;
  question_index: number;
  title: string;
  question: string;
  options: string[];
  due_count: number;
  next_due_ms: number | null;
}

/**
 * The questions of every module the user passed, by the date they come back.
 *
 * One query, and only the question and its options leave the database: the
 * answer key stays there, as in `toPublicModule`.
 */
export async function getReviewQueue(userId: number, now: Date): Promise<ReviewQueue> {
  const nowUtc = sql`${now.toISOString()}::timestamp`;
  const rows = await db.execute<QueueRow>(sql`
    with passed as (
      select ${progressRecords.moduleId} as module_id, min(${progressRecords.completedAt}) as passed_at
      from ${progressRecords}
      where ${progressRecords.userId} = ${userId} and ${progressRecords.score} >= ${PASS_SCORE}
      group by ${progressRecords.moduleId}
    ), questions as (
      select
        ${modules.id} as module_id,
        ${modules.title} as title,
        (item.position - 1)::int as question_index,
        item.content ->> 'question' as question,
        item.content -> 'options' as options,
        coalesce(${reviewCards.dueAt}, passed.passed_at + interval '1 day') as due_at
      from passed
      join ${modules} on ${modules.id} = passed.module_id
      cross join lateral json_array_elements(${modules.quizData}) with ordinality as item(content, position)
      left join ${reviewCards}
        on ${reviewCards.moduleId} = ${modules.id}
        and ${reviewCards.questionIndex} = item.position - 1
    )
    select
      module_id, title, question_index, question, options,
      (count(*) filter (where due_at <= ${nowUtc}) over ())::int as due_count,
      (extract(epoch from min(due_at) filter (where due_at > ${nowUtc}) over ()) * 1000)::float8 as next_due_ms
    from questions
    order by due_at, module_id, question_index
    limit ${SESSION_SIZE}
  `);

  const dueCount = rows[0]?.due_count ?? 0;
  const nextDueMs = rows[0]?.next_due_ms ?? null;
  const session = dueCount > 0 ? rows.slice(0, dueCount) : [...rows];

  return {
    dueCount,
    nextDueAt: nextDueMs === null ? null : new Date(nextDueMs),
    questions: session.map((row) => ({
      moduleId: row.module_id,
      questionIndex: row.question_index,
      moduleTitle: row.title,
      question: row.question,
      options: row.options,
    })),
  };
}

export interface ReviewAnswer {
  moduleId: number;
  questionIndex: number;
  answer: number;
}

export interface ReviewResult {
  isCorrect: boolean;
  correctAnswer: number;
  explanation: string | null;
  nextReviewAt: Date;
}

/**
 * Grades one review and schedules the next, or returns null when the user has
 * no such question to review.
 *
 * The answer is revealed even when missed, which `submitQuiz` never does. It is
 * safe only because the module was already passed: its on-chain record is
 * settled, and learning from a miss is the point of a review.
 */
export async function answerReview(
  userId: number,
  { moduleId, questionIndex, answer }: ReviewAnswer,
  now: Date,
): Promise<ReviewResult | null> {
  const [question, previous] = await Promise.all([
    findPassedQuestion(userId, moduleId, questionIndex),
    findCard(moduleId, questionIndex),
  ]);
  if (!question) return null;

  const isCorrect = answer === question.correctAnswer;
  const next = scheduleReview(previous ?? null, isCorrect, now);

  // The same question answered in two tabs is one review. Whoever writes second
  // finds a card that changed since it was read, and leaves it alone.
  const [saved] = await db
    .insert(reviewCards)
    .values({ moduleId, questionIndex, ...next })
    .onConflictDoUpdate({
      target: [reviewCards.moduleId, reviewCards.questionIndex],
      set: next,
      setWhere: previous ? eq(reviewCards.lastReviewAt, previous.lastReviewAt) : sql`false`,
    })
    .returning({ dueAt: reviewCards.dueAt });

  return {
    isCorrect,
    correctAnswer: question.correctAnswer,
    explanation: question.explanation ?? null,
    nextReviewAt: (saved ?? (await findCard(moduleId, questionIndex)) ?? next).dueAt,
  };
}

async function findPassedQuestion(
  userId: number,
  moduleId: number,
  questionIndex: number,
): Promise<QuizQuestion | undefined> {
  const [module] = await db
    .select({ quizData: modules.quizData })
    .from(modules)
    .innerJoin(progressRecords, eq(progressRecords.moduleId, modules.id))
    .where(
      and(
        eq(modules.id, moduleId),
        eq(modules.userId, userId),
        gte(progressRecords.score, PASS_SCORE),
      ),
    )
    .limit(1);
  return module?.quizData[questionIndex];
}

function findCard(moduleId: number, questionIndex: number) {
  return db.query.reviewCards.findFirst({
    where: and(eq(reviewCards.moduleId, moduleId), eq(reviewCards.questionIndex, questionIndex)),
  });
}
