import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/atoms/Button';
import { useFormatDate } from '@/lib/intl';
import { trpc } from '@/lib/trpc';

/**
 * What there is to review today, first thing on the dashboard.
 *
 * Shows nothing while loading or on error: the review page reports those, and
 * the rest of the dashboard does not depend on it.
 */
export function ReviewReminder() {
  const { t } = useTranslation('review');
  const navigate = useNavigate();
  const formatDate = useFormatDate();
  const { data: queue } = trpc.review.getQueue.useQuery();
  if (!queue) return null;

  const { dueCount, nextDueAt } = queue;
  if (dueCount === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {nextDueAt
          ? `${t('nothingDue')} ${t('nextOn', { date: formatDate(nextDueAt) })}`
          : t('empty')}
      </p>
    );
  }

  return (
    <section
      aria-labelledby="review-reminder"
      className="flex flex-wrap items-center justify-between gap-4 rounded-lg border-2 border-primary bg-card p-5"
    >
      <div className="min-w-0">
        <h2 id="review-reminder" className="font-display text-xl font-semibold tracking-tight">
          {t('due', { count: dueCount })}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('dueHint')}</p>
      </div>
      <Button className="h-11" onClick={() => navigate('/review')}>
        {t('open')}
      </Button>
    </section>
  );
}
