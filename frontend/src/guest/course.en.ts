import type { GuestLesson } from './course';

export const GUEST_COURSE_EN: readonly GuestLesson[] = [
  {
    id: 1,
    title: 'Retry without paying twice',
    topic: 'Idempotency',
    level: 'beginner',
    locale: 'en',
    estimatedTime: 2,
    content: `
You tap **Pay** and the screen freezes. Did it work? You tap again.

If the server treats each tap as a new order, you just paid twice.

## The problem

A lost reply looks exactly like a failed request. The app cannot tell them apart, so trying again is the sensible move. Making that safe is the server's job.

## The fix

An operation is **idempotent** when running it twice has the same effect as running it once.

- The app creates one key for the purchase and sends it with every try.
- The server stores the key before it charges.
- If the same key comes back, the server returns the first result and charges nothing.

## In this project

AI-DLH records a pass on the blockchain the same way. It saves the transaction's identity before sending it, so a retry continues that transaction instead of creating a second one.
`.trim(),
    quiz: [
      {
        question: 'Why can the app not tell if the payment worked?',
        options: [
          'Payments take a full day',
          'A lost reply looks like a failed request',
          'The server hides its errors',
          'The user tapped too fast',
        ],
        correctAnswer: 1,
        explanation: 'In both cases the app only sees that no answer came back.',
      },
      {
        question: 'What makes an operation idempotent?',
        options: [
          'It never fails',
          'It can only run once a day',
          'It gets faster every time',
          'Running it twice has the same effect as once',
        ],
        correctAnswer: 3,
        explanation: 'It may still fail. What matters is that repeating it changes nothing else.',
      },
      {
        question: 'When does the server store the key?',
        options: [
          'Before it charges',
          'After the refund',
          'At the end of the day',
          'Only when the charge fails',
        ],
        correctAnswer: 0,
        explanation: 'If it charged first and then crashed, no trace would stop the second charge.',
      },
      {
        question: 'The same key arrives again. What happens?',
        options: [
          'The card is charged again',
          'The customer is blocked',
          'The first result is returned',
          'A new key is created',
        ],
        correctAnswer: 2,
        explanation: 'The key proves the work was already done, so the server repeats the answer.',
      },
    ],
  },
  {
    id: 2,
    title: 'Wait longer before each retry',
    topic: 'Exponential backoff',
    level: 'beginner',
    locale: 'en',
    estimatedTime: 2,
    content: `
A service slows down. A thousand apps notice and retry at once. Now it has twice the work, and it goes down.

## The problem

Instant retries hit hardest when the service is weakest.

## The fix

With **exponential backoff**, each wait is longer than the last: 1 second, then 2, then 4, then 8. The service gets room to recover.

Two details make it work:

- **Jitter:** a small random delay, so the apps do not all come back together.
- **A limit:** after a few tries, stop and tell someone.

## Not every error deserves a retry

A timeout may pass. An invalid request fails every time, so repeating it only adds load.

## In this project

The blockchain queue waits longer after each failure and stops after a set number of attempts. A transaction the contract rejected is never retried.
`.trim(),
    quiz: [
      {
        question: 'Why are instant retries dangerous?',
        options: [
          'They delete data',
          'They use more memory in the app',
          'They add load when the service is weakest',
          'They always fail',
        ],
        correctAnswer: 2,
        explanation: 'A slow service gets more requests exactly when it can handle fewer.',
      },
      {
        question: 'What does exponential backoff change?',
        options: [
          'The wait grows after each failure',
          'The request gets smaller',
          'The server gets more memory',
          'The error message gets longer',
        ],
        correctAnswer: 0,
        explanation: 'Longer and longer waits give the service time to recover.',
      },
      {
        question: 'What is jitter for?',
        options: [
          'Encrypting the request',
          'Keeping apps from returning all at once',
          'Making the first try faster',
          'Counting the failures',
        ],
        correctAnswer: 1,
        explanation: 'Without it, every app that failed together would also retry together.',
      },
      {
        question: 'Which error is not worth retrying?',
        options: [
          'A timeout',
          'A dropped connection',
          'A busy server',
          'An invalid request',
        ],
        correctAnswer: 3,
        explanation: 'The other three can pass on their own. An invalid request stays invalid.',
      },
    ],
  },
  {
    id: 3,
    title: 'One job, one worker',
    topic: 'Job queues',
    level: 'intermediate',
    locale: 'en',
    estimatedTime: 2,
    content: `
Two workers look at the same queue. Both see job 42 waiting. Both start it. The customer gets two emails.

## The problem

"Check, then take" is two steps, and another worker can slip in between them.

## The fix

Let the database check and take in **one step**:

\`\`\`sql
UPDATE jobs SET status = 'running'
WHERE id = 42 AND status = 'waiting'
RETURNING id;
\`\`\`

Only one update can win. The other worker gets no row back and moves on.

## When a worker dies

A job that runs for too long goes back to the queue. The first worker may still wake up later, so each claim gets a new **token**, and a write that carries an old token is refused.

## In this project

The blockchain queue runs on Postgres and uses both ideas: one update to claim a job, and one token per claim.
`.trim(),
    quiz: [
      {
        question: 'Why did the customer get two emails?',
        options: [
          'Both workers took the same job',
          'The email server was slow',
          'The job had two addresses',
          'The queue was empty',
        ],
        correctAnswer: 0,
        explanation: 'Each one checked before the other had marked the job as taken.',
      },
      {
        question: 'How does the single UPDATE help?',
        options: [
          'It makes the job shorter',
          'It sends the email itself',
          'It deletes finished jobs',
          'It checks and takes in one step',
        ],
        correctAnswer: 3,
        explanation: 'With no gap between checking and taking, nobody can slip in.',
      },
      {
        question: 'What does the losing worker receive?',
        options: [
          'The same job',
          'No row, so it moves on',
          'A database crash',
          'The next token',
        ],
        correctAnswer: 1,
        explanation: 'The job is no longer waiting, so its update matches nothing.',
      },
      {
        question: 'What is the token for?',
        options: [
          'Paying the worker',
          'Sorting the queue',
          'Refusing a worker that lost the job',
          'Signing in to the database',
        ],
        correctAnswer: 2,
        explanation: 'A worker that wakes up late still holds the old token, so its write is refused.',
      },
    ],
  },
];
