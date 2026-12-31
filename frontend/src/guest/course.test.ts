import { describe, expect, it } from 'vitest';
import { getGuestCourse, GUEST_COURSES, resolveCourseLocale, type GuestLesson } from './course';

const lessons = Object.values(GUEST_COURSES).flat();
const label = ({ locale, id }: GuestLesson) => `${locale} lesson ${id}`;

const countWords = (text: string) => text.replace(/[#*`-]/g, ' ').split(/\s+/).filter(Boolean).length;

/** Time to read a lesson and its quiz, plus a pause to decide each answer. */
function estimateSeconds({ content, quiz }: GuestLesson): number {
  // Slower than an average adult reads silently, on purpose.
  const WORDS_PER_MINUTE = 200;
  const SECONDS_TO_DECIDE = 5;
  const quizText = quiz.flatMap(({ question, options }) => [question, ...options]).join(' ');
  const words = countWords(content) + countWords(quizText);
  return (words / WORDS_PER_MINUTE) * 60 + quiz.length * SECONDS_TO_DECIDE;
}

describe('guest course', () => {
  it.each(lessons.map((lesson) => [label(lesson), lesson] as const))(
    '%s fits in two minutes, quiz included',
    (_name, lesson) => {
      expect(estimateSeconds(lesson)).toBeLessThanOrEqual(120);
    },
  );

  it.each(lessons.map((lesson) => [label(lesson), lesson] as const))(
    '%s has four options per question and a valid answer key',
    (_name, { quiz }) => {
      for (const { options, correctAnswer } of quiz) {
        expect(new Set(options).size).toBe(4);
        expect(options[correctAnswer]).toBeDefined();
      }
    },
  );

  it('keeps the same lessons and answer key in every language', () => {
    const shape = (course: readonly GuestLesson[]) =>
      course.map(({ id, level, quiz }) => ({
        id,
        level,
        key: quiz.map(({ correctAnswer }) => correctAnswer),
      }));

    for (const course of Object.values(GUEST_COURSES)) {
      expect(shape(course)).toEqual(shape(GUEST_COURSES.en));
    }
  });

  it('serves Portuguese to Portuguese readers and English to everyone else', () => {
    expect(resolveCourseLocale('pt-BR')).toBe('pt-BR');
    expect(resolveCourseLocale('ja')).toBe('en');
    expect(resolveCourseLocale(undefined)).toBe('en');
    expect(getGuestCourse('pt-BR')[0].locale).toBe('pt-BR');
  });
});
