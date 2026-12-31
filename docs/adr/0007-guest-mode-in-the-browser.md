# ADR-0007: guest mode runs in the browser, on recorded lessons

- **Status:** Accepted (recorded on 2026-12-31)

## Context

Login is a wallet signature, so a visitor without MetaMask saw one screen and left. Most people who open this project's link to evaluate it are in that position. They need to finish a lesson and its quiz in about two minutes, and their visit must not cost an AI call, a transaction or a database wakeup.

## Decision

A guest session is answered in the browser. A terminating tRPC link (`frontend/src/guest/link.ts`) replaces the HTTP link while the session is a guest one, and serves three recorded lessons through the same typed procedures the pages already call. The session and its attempts live in `sessionStorage`, so they are erased with the tab.

Only `auth.login` and `cert.getByHash`, which need no session on the server either, go through to the API. Everything else that guest mode does not answer is refused.

## Alternatives rejected

- **Temporary users in Postgres, removed by a scheduled job.** It would exercise the real backend, but every curious visit would wake a scale-to-zero database that is billed per wakeup, and guest mode would go down with the API. It also needs users without a wallet, while `users.wallet_address` is `NOT NULL UNIQUE` and the payout queue assumes it.
- **A shared demo account.** Visitors would see and change each other's attempts, and a passing one would spend gas from the custodial wallet.
- **A separate demo page.** A second set of screens drifts from the product, and a reviewer would be judging something that is not the app.

## Consequences

- Guest mode works while the backend is down, and costs nothing per visit.
- The sample quizzes ship with their answer key. A guest pass is never paid or recorded, so there is nothing to farm. The three layers that protect generated modules are unchanged.
- Grading exists twice: `frontend/src/guest/grading.ts` mirrors `progress.submitQuiz`, as `lib/vark.ts` already mirrors the server's VARK rule. The shape is checked by the compiler and the rules by tests on each side, but a change to the rules has to be made in both.
- Guest mode shows the interface, not the pipeline. A passing guest attempt has `blockchainStatus: 'none'`, and the interface says it was not recorded instead of simulating a transaction.
- Spending limits for real users are a separate concern: a guest never reaches the code they protect.
