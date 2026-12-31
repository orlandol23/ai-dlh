import type { ModuleContent } from '../ai.service.js';
import type { AIProvider } from './types.js';

/**
 * A module recorded once and returned for every topic: no network, no key and
 * no cost. Enabled with AI_PROVIDER=recorded, so that the whole product can run
 * on a laptop and in CI with everything else being real.
 */
export class RecordedProvider implements AIProvider {
  readonly name = 'recorded' as const;

  async generateModule(): Promise<ModuleContent> {
    return structuredClone(RECORDED_MODULE);
  }

  async testConnection(): Promise<boolean> {
    return true;
  }
}

const RECORDED_MODULE: ModuleContent = {
  title: 'Idempotency: safe to repeat',
  estimatedTime: 5,
  content: `This is a recorded lesson. The server is running with \`AI_PROVIDER=recorded\`, so no AI provider was called.

## The problem

A client sends a request and the connection drops before the answer arrives. Did the server do the work? The client cannot know, so it sends the request again.

## The idea

An operation is **idempotent** when doing it twice leaves the system as if it had been done once. "Set the status to paid" is idempotent. "Add 10 to the balance" is not.

## In practice

Give each operation an identifier, and let a unique constraint in the database refuse the second one. Checking first and writing later leaves a gap where two requests both pass the check.`,
  quiz: [
    {
      question: 'Which of these operations is idempotent?',
      options: [
        'Add 10 to the balance',
        'Set the status to paid',
        'Append a line to the log',
        'Send the confirmation e-mail',
      ],
      correctAnswer: 1,
      explanation: 'Setting a value twice leaves the same value.',
    },
    {
      question: 'Why does a client repeat a request that may have succeeded?',
      options: [
        'Because servers ignore the first request',
        'Because repeating is faster',
        'Because it never received the answer',
        'Because the database asks for it',
      ],
      correctAnswer: 2,
      explanation: 'Without an answer, success and failure look the same to the client.',
    },
    {
      question: 'What reliably stops two concurrent requests from both writing?',
      options: [
        'A unique constraint in the database',
        'Checking first and writing later',
        'A longer timeout',
        'A log entry before each write',
      ],
      correctAnswer: 0,
      explanation: 'The database decides, so there is no gap between check and write.',
    },
  ],
};
