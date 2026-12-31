import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/atoms/Button';
import type { RouterOutputs } from '@/lib/trpc';
import { ReviewQuestion } from './ReviewQuestion';

interface ReviewSessionProps {
  questions: RouterOutputs['review']['getQueue']['questions'];
  onEnd: () => void;
}

/** One pass over a fixed list of questions, then how it went. */
export function ReviewSession({ questions, onEnd }: ReviewSessionProps) {
  const { t } = useTranslation('review');
  const navigate = useNavigate();
  const [position, setPosition] = useState(0);
  const [remembered, setRemembered] = useState(0);

  const question = questions[position];
  if (!question) {
    return (
      <div role="status">
        <p className="font-display text-2xl font-semibold tracking-tight">
          {t('doneTitle', { correct: remembered, total: questions.length })}
        </p>
        <p className="mt-2 max-w-prose text-muted-foreground">{t('doneHint')}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button className="h-11" onClick={() => navigate('/dashboard')}>
            {t('openDashboard')}
          </Button>
          <Button variant="outline" className="h-11" onClick={onEnd}>
            {t('more')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ReviewQuestion
      key={position}
      question={question}
      position={position + 1}
      total={questions.length}
      onAnswered={(isCorrect) => setRemembered((count) => count + (isCorrect ? 1 : 0))}
      onNext={() => setPosition(position + 1)}
    />
  );
}
