import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/atoms/Button';
import { toast } from '@/components/molecules/Toaster';
import { useFormatDate } from '@/lib/intl';
import { shuffledIndices } from '@/lib/shuffle';
import { trpc, type RouterOutputs } from '@/lib/trpc';
import { cn } from '@/lib/utils';

interface ReviewQuestionProps {
  question: RouterOutputs['review']['getQueue']['questions'][number];
  position: number;
  total: number;
  onAnswered: (isCorrect: boolean) => void;
  onNext: () => void;
}

/** One question: choose, check, then see the answer and when it comes back. */
export function ReviewQuestion({ question, position, total, onAnswered, onNext }: ReviewQuestionProps) {
  const { t } = useTranslation(['review', 'quiz']);
  const formatDate = useFormatDate();
  const [optionOrder] = useState(() => shuffledIndices(question.options.length));
  const [selected, setSelected] = useState<number | null>(null);

  const answerMutation = trpc.review.answer.useMutation({
    onSuccess: ({ isCorrect }) => onAnswered(isCorrect),
    onError: (error) => toast.error(t('review:answerError'), { description: error.message }),
  });
  const result = answerMutation.data;

  const check = () => {
    if (selected === null) return;
    const { moduleId, questionIndex } = question;
    answerMutation.mutate({ moduleId, questionIndex, answer: selected });
  };

  return (
    <section aria-labelledby="review-question" className="rounded-lg border bg-card p-6 sm:p-8">
      <p className="eyebrow">{t('quiz:progressLabel', { current: position, total })}</p>
      <p className="mt-1 text-sm text-muted-foreground">{question.moduleTitle}</p>
      <h2
        id="review-question"
        className="mt-4 font-display text-2xl font-semibold tracking-tight"
      >
        {question.question}
      </h2>

      <fieldset className="mt-6 space-y-3" disabled={Boolean(result) || answerMutation.isLoading}>
        <legend className="sr-only">{question.question}</legend>
        {optionOrder.map((index) => (
          <label
            key={index}
            className={cn(
              'flex min-h-11 items-center gap-3 rounded-lg border px-4 py-3 text-sm transition-colors sm:text-base',
              'focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background',
              result ? 'cursor-default' : 'cursor-pointer hover:border-border-strong hover:bg-accent',
              optionTone(index, selected, result),
            )}
          >
            <input
              type="radio"
              name="review-answer"
              className="accent-primary"
              checked={selected === index}
              onChange={() => setSelected(index)}
            />
            {question.options[index]}
          </label>
        ))}
      </fieldset>

      <div aria-live="polite">
        {result && (
          <div
            className={cn(
              'mt-6 border-s-4 ps-4',
              result.isCorrect ? 'border-s-success' : 'border-s-error',
            )}
          >
            <p className="font-semibold">
              {result.isCorrect ? t('review:correct') : t('review:incorrect')}
            </p>
            {!result.isCorrect && (
              <p className="mt-1">
                {t('review:answerWas', { answer: question.options[result.correctAnswer] })}
              </p>
            )}
            {result.explanation && (
              <p className="mt-1 text-sm text-muted-foreground">{result.explanation}</p>
            )}
            <p className="mt-3 font-mono text-xs text-muted-foreground">
              {t('review:comesBack', { date: formatDate(result.nextReviewAt) })}
            </p>
          </div>
        )}
      </div>

      <div className="mt-8 flex justify-end">
        {result ? (
          <Button className="h-11" onClick={onNext} autoFocus>
            {position === total ? t('review:finish') : t('review:next')}
          </Button>
        ) : (
          <Button
            className="h-11"
            onClick={check}
            disabled={selected === null || answerMutation.isLoading}
          >
            {answerMutation.isLoading ? t('review:checking') : t('review:check')}
          </Button>
        )}
      </div>
    </section>
  );
}

function optionTone(
  index: number,
  selected: number | null,
  result: RouterOutputs['review']['answer'] | undefined,
): string {
  if (result && index === result.correctAnswer) return 'border-success-border bg-success-bg';
  if (result && index === selected) return 'border-error-border bg-error-bg';
  return index === selected ? 'border-primary bg-primary/10' : 'border-input';
}
