import { describe, expect, it } from 'vitest';
import { scheduleReview, type ReviewState } from './review-schedule.js';

const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2026-06-01T12:00:00Z');

/** Reviews a new question on every due date and returns the waits, in days. */
function waitsFor(answers: boolean[]): number[] {
  let state: ReviewState | null = null;
  let now = START;
  return answers.map((remembered) => {
    // Through JSON, because that is how the memory comes back from the database.
    const saved: ReviewState | null = state && {
      ...state,
      memory: JSON.parse(JSON.stringify(state.memory)),
    };
    state = scheduleReview(saved, remembered, now);
    const wait = (state.dueAt.getTime() - now.getTime()) / DAY;
    now = state.dueAt;
    return wait;
  });
}

describe('scheduleReview', () => {
  it('waits longer each time the question is remembered', () => {
    expect(waitsFor([true, true, true, true])).toEqual([3, 14, 57, 196]);
  });

  it('brings a missed question back the next day', () => {
    expect(waitsFor([false])).toEqual([1]);
  });

  it('starts over with short waits after a lapse, and grows them again', () => {
    expect(waitsFor([true, true, false, true, true])).toEqual([3, 14, 2, 5, 13]);
  });

  it('keeps the two dates out of the saved memory, which has its own columns for them', () => {
    const { memory } = scheduleReview(null, true, START);

    expect(memory).not.toHaveProperty('dueAt');
    expect(memory).not.toHaveProperty('lastReviewAt');
  });
});
