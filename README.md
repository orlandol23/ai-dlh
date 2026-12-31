# AI-DLH: AI-Powered Decentralized Learning Hub

A full-stack Web3 learning platform: generative AI builds a study module on demand, the quiz is graded entirely server-side, and a passing score is written to Ethereum by an asynchronous, crash-safe on-chain queue.

![CI](https://github.com/orlandol23/ai-dlh/actions/workflows/ci.yml/badge.svg)
![Solidity](https://img.shields.io/badge/Solidity-0.8.20-363636)
![Hardhat](https://img.shields.io/badge/Hardhat-2.19-FFF100)
![viem](https://img.shields.io/badge/viem-2-1B1B1F)
![ethers](https://img.shields.io/badge/ethers.js-v6%20(server)-2535a0)
[![Sepolia](https://img.shields.io/badge/Sepolia-contract%20verified-2ea44f)](https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE#code)
![React](https://img.shields.io/badge/React-18-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5.3-3178C6)
![tRPC](https://img.shields.io/badge/tRPC-10-398CCB)
![Tests](https://img.shields.io/badge/tests-404%20passing-brightgreen)
![License](https://img.shields.io/badge/License-MIT-yellow)

> ### 🔗 The fastest way to inspect this project
>
> **[Read the contract on Etherscan](https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE#code)** — [`0x3C399AdD53c70DC828db096d6b953757494427CE`](https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE) on Sepolia, deployed with **verified source**. No wallet, no signup, no clone, and nothing that can go offline. The two `recordCompletion` transactions on it were placed by the queue described below, so it is also the pipeline's own receipt.

**🔗 Live demo, no wallet needed:** **[ai-dlh.vercel.app/demo](https://ai-dlh.vercel.app/demo)** opens a short lesson and its quiz, about two minutes in all.

Two things worth knowing before you click:

- **Guest mode is the interface, not the pipeline.** It runs on recorded lessons, entirely in your browser: no account, no AI call, nothing on-chain, and the progress is erased when the tab closes. Generating your own module and recording a pass on Sepolia need MetaMask, because login is a wallet signature. See [Guest mode](#guest-mode-the-same-screens-without-the-server).
- **The backend may be temporarily unavailable.** The API runs against serverless Postgres on a free tier with a monthly compute allowance. When that allowance is exhausted the database refuses connections until it resets, and the API goes down with it — wallet login and anything that needs data will fail. Guest mode and the contract link above do not depend on it.

---

## Screenshots

These show a wallet session, with modules generated on demand and results
recorded on-chain. Guest mode opens the same screens with the sample lessons.

The data in them is sample data, not real users.

**Dashboard** (`/dashboard`): progress, generated modules and on-chain status.

![Dashboard with sample attempts](docs/screenshots/p1-2-dashboard-populated-1440-light.png)

**Quiz** (`/module/:id`): graded on the server, so the answer key never reaches the browser.

![Quiz question with four options](docs/screenshots/p1-3-module-quiz-desktop-1440.png)

---

## The Web3 problem this project actually solves

Writing to a blockchain from a web backend is not a function call, it is a distributed systems problem. Transactions get stuck, gas spikes, the RPC node times out, the process restarts mid-flight, and the user is still waiting on an HTTP response. Most portfolio dApps ignore this and call `contract.method()` inside the request handler.

This project treats the chain write as what it is: an unreliable, asynchronous side effect that must happen **exactly once**.

### The on-chain write pipeline

When a user passes a quiz (score >= 70), the API returns immediately and the write is handed to a queue backed by Postgres, not by an in-memory job runner:

- **Atomic claim, fenced by a token.** A worker takes a row with a single conditional `UPDATE ... WHERE id = ? AND (claimable) RETURNING`. Losers of the race get an empty result and exit cleanly, so multiple workers never grab the same job. The claim also mints a fresh `blockchain_lock_token`, and every later write is guarded by it rather than by the status: a row whose stale lock was reclaimed is still `processing`, so a status-only guard would let the superseded worker overwrite the one that owns the row now. A write that matches nothing is reported rather than assumed to have applied.
- **Attempt counted at claim time.** A process that dies mid-broadcast still consumes an attempt, which prevents infinite retry loops after a crash.
- **Exponential backoff with an error taxonomy.** Retries follow a fixed schedule and errors are classified: a contract revert is permanent and parks the row as `failed_permanent`, while `INSUFFICIENT_FUNDS` stays retryable on purpose because the wallet can be topped up.
- **Replace-by-fee, same ordering as the initial send.** A transaction that does not confirm within the timeout is replaced on the same nonce with fees bumped 25 percent. The replacement is signed locally, its hash is journaled, and only then are the bytes handed to the node — never `sendTransaction`, which signs and broadcasts in one call and would learn the replacement's hash from an acknowledgement that can be lost. If the journal write reports the lock lost, the replacement is not broadcast at all.
- **Sign, journal, then broadcast; recover from receipts.** The path to a duplicate on-chain record is a row that has a transaction in flight and does not say so: the row stays `processing`, the stale lock expires, and the next worker sends a brand-new transaction for a completion that was already broadcast. For the initial send, signing, broadcasting and waiting are three separate calls, and the nonce and hash are written to the row **between the first two**. That ordering is possible because signing is local: a signed transaction already carries its final hash, so the row can name the exact transaction before any node has seen it. It matters because a broadcast whose acknowledgement is lost to a socket reset or an RPC timeout has already been accepted by the node — learning the hash from the acknowledgement leaves exactly the hole it was meant to close, with no crash required. The replace-by-fee path (see above) gives replacements the same guarantee: both the initial hash and every fee-bumped one are in the journal before their bytes go out. A reclaimed row is resolved from those receipts: every journaled hash is looked up, and the first one that mined decides the outcome — confirmed if status 1, permanently failed if it reverted — so a replacement that mined while its original was superseded confirms the record instead of reporting the nonce as consumed by an unknown transaction. When nothing mined, the worker re-broadcasts the SAME nonce instead of allocating a new one, so at most one transaction can ever take that slot. When the nonce was consumed by a transaction that is not in the journal, the cause decides. If another record of the queue is confirmed on that nonce, this one never reached the node and its transactions can never mine, so it is sent again on a new nonce. Otherwise the custodial wallet was spent from elsewhere, which needs a human and not a retry.
- **Idempotency enforced by the database.** A partial unique index guarantees at most one on-chain payout per (user, module). The application also checks first, and a lost race surfaces as a `23505` unique violation that is caught and downgraded instead of double-paying.
- **Stale lock recovery.** Rows stuck in `processing` past a timeout are reclaimed, so a hard kill does not strand work.
- **Wallet balance monitor.** The custodial wallet balance is polled and exposed on the health endpoint, because a rail that runs out of gas should be visible before it fails.
- **Event-driven worker, polling only as a safety net.** The endpoints that enqueue work wake the worker directly, so a fresh record is processed in milliseconds; while the queue drains it re-polls at the fast interval. Once empty, the worker sleeps until the earliest scheduled retry (or stale lock), capped at a safety-net ceiling measured in hours. This is not micro-optimisation — it is what stops a background worker from bankrupting a serverless database, and it took two lessons to learn. A fixed 15-second poll never lets a scale-to-zero Postgres suspend, which burned the entire monthly compute allowance with zero traffic and took the deployment offline. The first fix — exponential idle backoff up to a 30-minute ceiling — cut queries 120× yet still blew the allowance, because the provider bills a full suspend-window minimum (~5 minutes on Neon's free plan) for every wakeup: 48 wakeups a day is ~4 hours of billed compute regardless of how little the polls do. What a scale-to-zero database bills for is the number of times it is woken, so the design goal is not "poll less often" but "do not poll at all unless something is scheduled".

State machine: `pending -> processing -> confirmed | failed | failed_permanent`.

#### Watching it work

`docker compose --profile metrics up --build` also starts Prometheus and a Grafana dashboard at `http://localhost:3001`. Below, the local chain was unreachable for one minute (16:38) while learners were passing quizzes: confirmations stop, 13 records pile up, and the queue drains on its own as soon as the chain is back. All 65 passes were recorded and none needed a person.

![Grafana dashboard: attempts by result, records waiting, AI requests and the age of the last poll](docs/screenshots/queue-dashboard.png)

The counters live in the server's memory, and the backlog is measured right after a poll, while the database is awake anyway. So Prometheus can read `/metrics` every few seconds without waking a scale-to-zero Postgres. The endpoint asks for a token, and does not exist when `METRICS_TOKEN` is not set.

#### What "exactly once" actually means here

Worth stating precisely, because the phrase is used loosely and a queue that promises more than it delivers is worse than one that promises less.

What is guaranteed is **at most one on-chain record per completion**, and it is guaranteed by the nonce rather than by care. A completion never gets a second nonce: the first one is fixed before the transaction is signed and every later attempt recovers that same slot, so two transactions for one completion cannot both mine — the second is rejected as a nonce that is already used. The database backs this from the other side with a partial unique index on (user, module).

What is **not** guaranteed is that the completion always reaches the chain. Three outcomes park a record for a human instead: the attempt budget runs out, the contract reverts, or the journaled nonce turns out to have been consumed by a transaction this row never signed. All three are visible as `failed_permanent` with the error on the row, and none of them silently writes twice. Delivery is therefore best-effort with a bounded number of attempts; uniqueness is the part that is absolute.

The third case is worth separating from the other two, because it used to be much broader. While the hash was learned from the broadcast's acknowledgement, a lost acknowledgement whose transaction then mined landed here: the completion was on-chain, under a hash nobody had written down, and the row read `failed_permanent`. Journaling the signed hash before broadcasting removes that reading entirely, for the initial send and for fee-bump replacements alike — a transaction cannot exist without the row naming it — so what remains is the genuine case of the custodial wallet being spent from somewhere other than this queue.

One more limit, documented in the service itself rather than hidden: this worker assumes a **single instance**, which is the current deployment. The claim and the fence are safe with several, but two instances sharing one custodial wallet still contend for nonces, and one of the two broadcasts is simply rejected as underpriced. Horizontal scaling means moving the claim to `FOR UPDATE SKIP LOCKED` and electing a single sender, not just running more containers.

### Wallet-signature authentication

Login is a signed [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) message (Sign-In with Ethereum), not a password. Two parties check it, because each one can see something the other cannot:

- **The wallet knows which site is asking.** The standard format lets it compare the domain in the message with the site that opened the prompt, and warn when they differ. No server can do that: a phishing site that relays our own challenge sends us a request identical to a real one.
- **The server knows which challenges it issued.** The nonce comes from `auth.getNonce`, is stored for one wallet and is good for one login within five minutes. A single conditional `UPDATE` checks and spends it inside the login transaction, so of two concurrent logins with the same signature only one finds it unspent.
- **The rest is strict on purpose.** The server accepts one exact message, the recovered address must match the claimed one, and the domain and URI must be ours.
- **Signing out is real.** Each token carries the user's `token_version`, compared on every request. Signing out raises it, which ends every session of the account at once.

The threat model, and why the nonce alone was not enough, is in [ADR-0009](docs/adr/0009-siwe-login-and-revocable-sessions.md).

**Public certificates do not identify the learner.** The contract records every completion under the server's wallet, so the certificate page would be the only place tying a public transaction to a person's address. It shows the result and the transaction, never the wallet, and its link is a random code that cannot be derived from the chain ([ADR-0010](docs/adr/0010-opaque-certificate-links.md)).

### The smart contract

[`contracts/contracts/LearningProgress.sol`](contracts/contracts/LearningProgress.sol) is a small append-only progress registry: Solidity 0.8.20, OpenZeppelin v5, one state-changing function, four views, one indexed event, covered by 23 Hardhat tests using ethers v6 and TypeChain bindings.

**It is live on Sepolia, with verified source:**

| | |
|---|---|
| Address | [`0x3C399AdD53c70DC828db096d6b953757494427CE`](https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE) |
| Network | Ethereum Sepolia (chain ID 11155111) |
| Source code | [Verified on Etherscan](https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE#code), readable without cloning |
| On-chain activity | Two `recordCompletion` calls, both sent by the custodial backend wallet |

Deployment is the tail end of the pipeline described above, so those two transactions are the pipeline proving itself end to end: quiz graded server-side, row queued in Postgres, worker claimed it, transaction signed and broadcast, receipt confirmed.

**Honest scope.** This contract is deliberately simple, and it is worth being precise about what it is and is not:

- Writes are made by a **custodial backend wallet**, so `msg.sender` is the server, not the learner. That is visible on Etherscan: the contract creator and the sender of both transactions are the same backend address. Records are attributable through the indexed `ModuleCompleted` event, not through per-user on-chain ownership.
- It is **not** a token, an NFT, a soulbound credential, or an ERC-4626 vault. There is no `onlyOwner` logic, no pausing, no upgradeability.
- Two transactions is **demo volume**, not production traffic. The interesting engineering is the queue that puts them there reliably, not the count.
- To run your own instance, deploy your own copy and set `CONTRACT_ADDRESS`, or point it at the address above for read-only use.

Moving to a user-owned, soulbound credential (ERC-5192) is the next step on the contract roadmap, and it is a redesign rather than a patch, for the reason stated above.

---

## Type safety from the database to the UI

The API is tRPC v10, so the React client consumes the server's router **type**, not a generated SDK or a hand-written fetch wrapper:

```ts
// frontend/src/lib/trpc.ts
import type { AppRouter } from '../../../server/routers';
export const trpc = createTRPCReact<AppRouter>();
```

Rename a procedure or change a return shape on the server and the frontend fails to compile. Zod validates every input at the boundary, and Drizzle types the Postgres schema, so a column rename propagates the same way. The contract layer is typed by TypeChain inside the Hardhat test suite, while the server talks to the chain through an explicit minimal ABI.

---

### Guest mode: the same screens without the server

That type is also what makes guest mode small. The pages call the same procedures in both cases, and a tRPC link decides who answers:

```ts
// frontend/src/lib/trpc.ts
splitLink({
  condition: (operation) => isAnsweredLocally(operation, useAuthStore.getState().isGuest),
  true: guestLink,          // recorded course, in the browser
  false: httpBatchLink(...) // the API
})
```

- **The contract is enforced by the compiler.** The local answers are typed with the server's own inputs and outputs, so changing a procedure on the server breaks guest mode at build time instead of silently.
- **It fails closed.** Only wallet login and the public certificate lookup leave the browser. Any other procedure is refused in a guest session, including ones that do not exist yet, so a guest can never spend an AI call or gas.
- **It erases itself.** The session lives in `sessionStorage`, which the browser clears with the tab, and a guest never overwrites a wallet session open in another tab.
- **It has one honest difference.** The sample quizzes ship with their answer key, because there is no server in the loop. That is acceptable only because a guest pass is worth nothing: it is never paid and never recorded. Generated modules keep the guarantees described below.

The reasoning, and why it is not a temporary row in Postgres, is in [ADR-0007](docs/adr/0007-guest-mode-in-the-browser.md).

## Spaced review: the questions come back

Passing a quiz proves that something was understood today. So each question of a passed module returns just before it would be forgotten: after 3 days if it was remembered, then 14, then 57, and sooner after a miss.

![A review question answered wrong: the right answer, the explanation and the date it comes back](docs/screenshots/review-question.png)

- **FSRS-6 picks the day**, through [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs). It is the open algorithm Anki offers.
- **One query builds the queue.** It expands the stored quizzes, joins the few questions already reviewed and works out the first date of the others. Passing a quiz writes nothing extra, and old modules are included without a backfill.
- **It replaced learning styles as the central idea.** The app used to claim that matching a lesson to a VARK style improves learning, and [research does not support that](https://pubmed.ncbi.nlm.nih.gov/26162104/). Recalling answers and spacing them out [has better evidence](https://pmc.ncbi.nlm.nih.gov/articles/PMC10950551/), although effects vary between studies. The questionnaire stays, as a preference for how lessons are written.

Guest mode has it too: pass a [sample lesson](https://ai-dlh.vercel.app/demo) and open Review. The reasoning is in [ADR-0011](docs/adr/0011-spaced-review-instead-of-learning-styles.md).

## AI layer: multi-provider with failover

Content generation is not tied to a single vendor. A router picks the provider and falls back **across vendors** when one fails:

| Provider | Model | Role |
|---|---|---|
| Google Gemini | 2.5 Flash | default |
| Anthropic Claude | Sonnet | premium tier |
| Alibaba Qwen | DashScope | region-specific routing |

The response shape is validated with Zod regardless of provider, and the module records which provider actually served it. Prompts are assembled by a shared builder that applies the learner's presentation preference (visuals, dialogue, text or hands-on examples).

### Spending limits: the bill has a ceiling

Per-user limits do not bound the total, because a wallet is free to create. So the whole deployment also has a daily allowance for each thing that costs money: 50 AI requests and 20 transactions by default, both configurable, with 0 as a kill switch.

- **Counted before paying, atomically.** One `INSERT ... ON CONFLICT DO UPDATE ... WHERE used < limit RETURNING` checks and increments together, so two requests can never both take the last unit. It lives in Postgres, so a restart does not hand out a second allowance.
- **Every paid request counts.** A fallback to another provider takes a second unit, and SDK retries are off.
- **Clear answers at the limit.** Generation returns 429 with the reset time. A certificate waits in the queue until the next day instead of failing, and a transaction already in flight is always allowed to finish.

The reasoning is in [ADR-0008](docs/adr/0008-daily-spending-limits.md).

### Quiz integrity: graded server-side, in three layers

The answer key of a generated module never reaches the browser:

1. **Sanitized output.** Every module egress point strips `correctAnswer` and `explanation`; the public type is literally `Pick<QuizQuestion, 'question' | 'options'>`.
2. **Per-question reveal.** After grading, the correct answer comes back **only for the questions the user already got right**, even on a passing attempt. The full key appears only later, in the [spaced review](#spaced-review-the-questions-come-back) of a module already passed, when there is no certificate left to win with it.
3. **One payout per module.** The partial unique index described above makes a second on-chain write for the same (user, module) impossible at the database level.

---

## Architecture

```
React 18 + Vite            Node 24 + Express            Ethereum Sepolia
+-------------------+      +---------------------+      +------------------+
|  UI, Zustand      |      |  tRPC routers       |      |  LearningProgress|
|  tRPC client      |<---->|  Zod validation     |      |  (Solidity 0.8.20)|
|  viem wallet      |      |  rate limiting      |      +--------^---------+
+-------------------+      |  AI provider router |               |
                           |  on-chain queue ----|---------------+
                           +----------+----------+   ethers v6, custodial
                                      |                signer, RBF, retry
                                +-----v-----+
                                | Postgres  |
                                | Drizzle   |
                                | (queue is |
                                |  the SoR) |
                                +-----------+
```

Postgres is the system of record for queue state, which is why a restart never loses a pending chain write.

---

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | React 18, TypeScript 5.3, Vite 5, Tailwind, Zustand, TanStack Query v4, Radix UI, i18next, viem, Sentry |
| Backend | Node 24, Express, tRPC v10, Drizzle ORM, PostgreSQL, Zod, Winston, JWT, Vitest |
| Contracts | Solidity 0.8.20, Hardhat, OpenZeppelin v5, ethers v6, TypeChain |
| Web3 client | viem 2 in the frontend (wallet login, since #29; no wagmi, see limitations); ethers v6 server-side (signature verification + custodial queue signer) |
| AI | Google Gemini, Anthropic Claude, Alibaba Qwen |
| CI | GitHub Actions: lint, typecheck, tests and build for frontend and backend; compile and tests for contracts; end-to-end tests in a browser against the Docker stack |

---

## Running it locally

### Everything, with one command

Docker is the only requirement: no account, no API key, no funded wallet.

```bash
git clone https://github.com/orlandol23/ai-dlh.git
cd ai-dlh
docker compose up --build        # then open http://localhost:8080
```

This starts Postgres, a local Ethereum chain with the contract deployed, the API and the site. The login, the grading, the queue and the transactions are the real ones, on your machine. The AI answer is a recording (`AI_PROVIDER=recorded`), so every topic gives the same module; set `AI_PROVIDER=auto` and `GEMINI_API_KEY` to generate for real. Signing in needs a browser wallet such as MetaMask on any account, even an empty one, because it signs a message and sends nothing. The links to Etherscan do not work here, since the transactions are on your own chain.

### For development, against Sepolia

Requires Node 24+, PostgreSQL, a Sepolia RPC URL, a funded test wallet, and at least a Gemini API key. The backend validates its environment on boot and exits if anything required is missing, so there is no half-configured state.

```bash
npm install

cp .env.example .env
# fill in: DATABASE_URL, ETHEREUM_RPC_URL, PRIVATE_KEY,
#          CONTRACT_ADDRESS, GEMINI_API_KEY, JWT_SECRET (32+ chars)

npm run generate:wallet          # creates the custodial backend wallet
npm run deploy:contract          # deploy to Sepolia, then paste the address into .env
npm run db:push                  # apply the schema

npm run dev                      # frontend on :5173, backend on :3000
```

To look at the interface only, run `npm run dev:frontend` and open `/demo`: guest mode needs none of the variables above.

## Tests

404 tests pass across the three workspaces. Run each one directly:

```bash
cd server    && npx vitest run     # 237 tests, 22 files
cd frontend  && npx vitest run     # 144 tests, 17 files
cd contracts && npx hardhat test   #  23 tests
```

Use those three commands rather than the root `npm test`, which only covers contracts and backend and starts Vitest in watch mode.

The end-to-end tests drive a browser against the Docker stack, on every pull request. A new user signs in with a real signature, generates a module, passes the quiz, waits for the queue to record it on the chain and opens the public certificate; another test passes the same quiz five times at once and checks that a single record is paid for; a third passes five quizzes at once and checks that all are recorded; a fourth checks who may review a question and when it comes back; the last one reaches the daily AI limit.

```bash
npx playwright install chromium
DAILY_LIMIT_AI_CALLS=9 docker compose up --build --wait
DAILY_LIMIT_AI_CALLS=9 npm run test:e2e
```

Coverage percentages are not published because they are not measured in CI.

## Performance work

The frontend entry chunk was cut by lazy-loading routes and splitting vendor bundles:

| | Entry chunk | gzip |
|---|---|---|
| Before | 1,044.91 kB | 344.57 kB |
| After | 259.94 kB | 82.68 kB |
| Change | **-75.1%** | **-76.0%** |

Measured by building the commit before the change and the current HEAD with the same toolchain. To be precise about what that number means: vendor chunks are module-preloaded, so the **first-paint payload** drops by roughly 30 percent, while the **entry chunk itself** drops 75 percent. The app grew from 2,730 to 4,213 modules over the same period and the entry still shrank.

---

## Project status

**Working:** guest mode without a wallet, wallet-signature auth, AI module generation with cross-vendor failover, server-side quiz grading, the asynchronous on-chain write queue with retry and idempotency, spaced review of passed quizzes, lessons written in the presentation the learner prefers, public certificate page, progress dashboard, internationalization scaffolding for 6 locales, Sentry instrumentation (activates when a DSN is set), queue and spending metrics for Prometheus (activate when a token is set).

**Not built yet:** user profiles, rankings and badges, PWA support.

## Known limitations

Stated explicitly, because a portfolio that hides its edges is not worth reading:

- **The frontend and the API are deployed separately.** The frontend runs on Vercel, the backend on Railway, and the contract lives on Sepolia. The frontend reaches the API through `VITE_API_URL`, which is baked in at build time, so a frontend redeploy is required whenever the API URL changes.
- **The contract writes custodially.** Completions are recorded under the backend wallet's address, not the learner's, so a per-user on-chain read would return empty. The UI reads queue status and the transaction hash from Postgres instead. Per-user on-chain reads will only make sense once the ERC-5192 redesign puts records under the learner's own wallet.
- **Guest mode does not exercise the backend.** It shows the interface with recorded lessons in English and Portuguese; the AI generation, the server-side grading and the on-chain queue only run in a wallet session.
- **Per-user rate limiting is in-memory.** The daily spending limits are in Postgres, but the hourly limits per user are not: that counter is per-instance and resets on redeploy. That is a deliberate trade-off for a single-instance deployment and needs Redis before scaling horizontally.
- **The database is a free-tier serverless Postgres with a monthly compute allowance.** When it is exhausted the database refuses connections until the allowance resets, and the API is down for the remainder of the month. The queue worker is event-driven precisely so an idle deployment wakes the database only a handful of times a day (the safety-net poll); the allowance is a free-tier constraint, not an architectural one. Two operational corollaries: point uptime monitors at `/healthz` (no I/O), never at `/health`, whose database probe would keep the compute awake around the clock; and treat any unexplained allowance burn as "something is waking the database" — the provider's monitoring dashboard shows compute-active periods, which reveal the wakeup cadence and therefore the culprit.
- **Translations are partly machine-generated.** English and Brazilian Portuguese are human-written; Spanish, French, Japanese and Arabic are machine-translated and flagged in the source as pending human review.
- **The end-to-end tests cover the main path, not every screen.** They run on a local chain with a scripted wallet and a recorded AI answer. A real MetaMask, Sepolia itself and the AI providers are outside what CI can check.
- **Solidity static analysis is gated, not audited.** CI runs Slither (fails on medium and high findings) and a gas regression gate (2% tolerance against `contracts/gas-baseline.json`). That is a lint, not a security audit; the contract has not been audited.
- **Reference documentation is thin.** The standalone architecture and API documents described an earlier single-provider version without the queue or VARK, so they were removed rather than left to mislead. This README and the ADRs under `docs/adr/` are the current source of truth; `docs/DEPLOYMENT.md` has been rewritten for the real Vercel + Railway + Neon topology, but it is not as deep as this README on the engineering rationale.

## Roadmap

- [ ] ERC-5192 soulbound certificate minted to the learner's own wallet
- [x] SIWE / EIP-4361 in place of the hand-rolled signature scheme ([#44](https://github.com/orlandol23/ai-dlh/pull/44))
- [x] Slither and a gas regression gate in CI ([#35](https://github.com/orlandol23/ai-dlh/pull/35))
- [ ] Multi-chain queue: keep the free tier on a testnet, mint paid certificates on an L2
- [x] Playwright end-to-end tests on every pull request, against the Docker stack ([#47](https://github.com/orlandol23/ai-dlh/pull/47))
- [ ] Human review pass over the machine-translated locales

## License

MIT, see [LICENSE](LICENSE).

Built by [@orlandol23](https://github.com/orlandol23).
