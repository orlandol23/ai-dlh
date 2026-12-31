# ADR-0008: daily spending limits, counted in Postgres before the paid call

- **Status:** Accepted (audit finding H5 and master plan 0b.4; recorded on 2026-12-31)

## Context

Two things cost the project money: AI provider requests and gas from the custodial wallet. Both were limited per user and per hour. That bounds one user, not the bill, because a user is a wallet signature and a wallet is free to create.

## Decision

The whole deployment has a daily allowance per resource, reset at 00:00 UTC:

| Resource | One unit is | Variable | Default |
|---|---|---|---|
| `ai_call` | one request to an AI provider | `DAILY_LIMIT_AI_CALLS` | 50 |
| `onchain_tx` | one nonce of the custodial wallet | `DAILY_LIMIT_ONCHAIN_TX` | 20 |

`spendDailyAllowance` (`server/services/daily-budget.service.ts`) takes a unit immediately before the paid side effect, in one statement:

```sql
INSERT INTO daily_usage (day, resource, used) VALUES ($1, $2, 1)
ON CONFLICT (day, resource) DO UPDATE SET used = daily_usage.used + 1
WHERE daily_usage.used < $limit
RETURNING used;
```

No row back means the limit was reached. It is the conditional-write pattern the queue already uses to claim records.

What happens at the limit depends on whether someone is waiting:

- **AI generation** answers `TOO_MANY_REQUESTS` with the reset time, and no provider is called.
- **On-chain registration** is postponed: the record goes back to `pending` until the reset. The learner's result is already saved, so nothing is lost.

## Details that are easy to get wrong

- **A fallback is a second paid request** and takes a second unit. The Anthropic SDK's own retries are switched off for the same reason.
- **Units are never refunded.** A provider can bill a call that failed on our side.
- **It fails closed.** If the counter cannot be written, the paid call does not happen.
- **Recovery and fee bumps are exempt.** They reuse a nonce that was already counted. Stopping one half-way would block every later nonce of the wallet.
- **Postponing gives the attempt back.** The claim counts an attempt before anything is sent. Without returning it, a few busy days would turn a good record into `failed_permanent`.

## Alternatives rejected

- **The in-memory limiter that already exists.** It resets on every deploy and restart, so a crash loop would hand out a fresh allowance each time.
- **Read the counter, then call, then increment.** Two requests can read the same last unit.
- **A limit in money instead of units.** It needs token prices per provider and a gas price per transaction, and both change. Units times the worst price give the same ceiling with nothing to maintain.

## Consequences

- The worst day is known in advance: 50 requests, all on the most expensive provider, cost about US$ 6 at the price estimated in the master plan (US$ 0.12 each).
- A limit shared by everyone can be used up by one person with several wallets. The bill is bounded, availability is not. The per-user limits stay as the first line of defence.
- The gas limit counts transactions, so the cost still follows the gas price. That is enough on a testnet and has to be revisited before mainnet.
- The table is one row per day and resource, so it needs no cleanup.
