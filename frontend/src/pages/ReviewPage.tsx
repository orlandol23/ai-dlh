import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/atoms/Button';
import { Skeleton } from '@/components/atoms/Skeleton';
import { ReviewSession } from '@/components/review/ReviewSession';
import { useFormatDate } from '@/lib/intl';
import { trpc, type RouterOutputs } from '@/lib/trpc';

type Questions = RouterOutputs['review']['getQueue']['questions'];

/**
 * Spaced review: the questions of passed quizzes, brought back just before
 * they would be forgotten.
 *
 * Starting copies the questions out of the query, so a background refetch
 * cannot change the session under the person answering it.
 */
export const ReviewPage = () => {
  const { t } = useTranslation('review');
  const [session, setSession] = useState<Questions | null>(null);
  const utils = trpc.useUtils();

  const endSession = async () => {
    await utils.review.getQueue.invalidate();
    setSession(null);
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:px-6"
    >
      <p className="eyebrow">{t('eyebrow')}</p>
      <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">{t('title')}</h1>
      <div className="mt-3 h-0.5 w-full bg-foreground/90" aria-hidden="true" />
      <div className="mt-8">
        {session ? (
          <ReviewSession questions={session} onEnd={endSession} />
        ) : (
          <ReviewOverview onStart={setSession} />
        )}
      </div>
    </main>
  );
};

function ReviewOverview({ onStart }: { onStart: (questions: Questions) => void }) {
  const { t } = useTranslation('review');
  const navigate = useNavigate();
  const formatDate = useFormatDate();
  const { data: queue, error, refetch } = trpc.review.getQueue.useQuery();

  if (error) {
    return (
      <div role="alert">
        <p className="text-lg font-semibold">{t('errorTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{error.message}</p>
        <Button className="mt-4 h-11" onClick={() => void refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (!queue) {
    return (
      <div role="status" aria-label={t('loading')}>
        <Skeleton className="h-32 rounded-lg" />
      </div>
    );
  }

  const { dueCount, nextDueAt, questions } = queue;
  if (questions.length === 0) {
    return (
      <>
        <p className="max-w-prose text-lg">{t('empty')}</p>
        <Button className="mt-6 h-11" onClick={() => navigate('/dashboard')}>
          {t('openDashboard')}
        </Button>
      </>
    );
  }

  const isDue = dueCount > 0;
  return (
    <>
      <p className="font-display text-2xl font-semibold tracking-tight">
        {isDue ? t('due', { count: dueCount }) : t('nothingDue')}
      </p>
      <p className="mt-2 max-w-prose text-muted-foreground">
        {isDue || !nextDueAt ? t('dueHint') : t('nextOn', { date: formatDate(nextDueAt) })}
      </p>
      <Button
        variant={isDue ? 'primary' : 'outline'}
        className="mt-6 h-11"
        onClick={() => onStart(questions)}
      >
        {isDue ? t('start') : t('ahead')}
      </Button>
    </>
  );
}
