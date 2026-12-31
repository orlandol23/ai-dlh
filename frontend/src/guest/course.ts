import { GUEST_COURSE_EN } from './course.en';
import { GUEST_COURSE_PT_BR } from './course.pt-BR';

/**
 * The recorded sample course for guests: three short lessons on the problems
 * this project's own on-chain queue has to solve.
 *
 * Written by hand and shipped with the frontend, so opening it costs no AI
 * call, no database wakeup and no gas. The answer key ships with it too. That
 * is acceptable here and only here: a guest pass is never paid or recorded, so
 * there is nothing to farm. Generated modules keep their key on the server.
 *
 * Every locale must describe the same lessons in the same order, with the
 * correct option at the same index (course.test.ts): attempts are stored by
 * position and have to survive a language switch.
 */
export interface GuestQuizQuestion {
  question: string;
  options: string[];
  correctAnswer: number; // 0-3
  explanation: string;
}

export interface GuestLesson {
  id: number;
  title: string;
  topic: string;
  level: 'beginner' | 'intermediate' | 'advanced';
  locale: GuestCourseLocale;
  estimatedTime: number; // in minutes, quiz included
  content: string; // Markdown
  quiz: GuestQuizQuestion[];
}

export type GuestCourseLocale = 'en' | 'pt-BR';

export const GUEST_COURSES: Readonly<Record<GuestCourseLocale, readonly GuestLesson[]>> = {
  en: GUEST_COURSE_EN,
  'pt-BR': GUEST_COURSE_PT_BR,
};

/** The course is written in English and Portuguese; other languages read English. */
export function resolveCourseLocale(language: string | undefined): GuestCourseLocale {
  return language === 'pt-BR' ? 'pt-BR' : 'en';
}

export function getGuestCourse(locale: GuestCourseLocale): readonly GuestLesson[] {
  return GUEST_COURSES[locale];
}
