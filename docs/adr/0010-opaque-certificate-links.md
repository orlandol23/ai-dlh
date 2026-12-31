# ADR-0010: certificate links carry a random code, and the page shows no wallet

- **Status:** Accepted (audit decision of 2026-09-06, master plan 0b.5; recorded on 2026-12-31)

## Context

A certificate link was the hash of its transaction, and the page behind it showed the learner's wallet address.

On-chain, every completion is recorded by the server's own wallet, so the blockchain does not say who the learner is. The certificate endpoint did. Anyone could list the contract's transactions on the explorer, ask the endpoint about each one, and get the wallet of every learner together with what they studied and their score. Showing a shortened address does not help, because it still identifies the wallet on the explorer.

## Decision

1. **The public endpoints never return the wallet**, for any link. This is the part that closes the leak.
2. **New links use a random code** (`progress_records.cert_token`, a UUID made by Postgres). It cannot be derived from the chain, so only the learner can hand out the link.
3. **Links already shared keep working.** The transaction hash is still accepted, and returns the same page without the wallet.

## Why the old links stay

The plan said to retire the lookup by hash or restrict it to the owner. Certificates exist to be shared, and links already posted on LinkedIn cannot be edited. Without the wallet, looking up a hash reveals only the lesson title and level, on top of the topic, score and date that the transaction itself already makes public.

## Consequences

- The page proves that this app recorded that result, not who earned it. The learner proves that by being the one who shares the link. Proof of ownership comes with the soulbound certificate in phase C4, minted to the learner's own wallet.
- Every existing record gets a code in the migration, so old certificates have a new-style link too.
- The owner still sees the transaction hash and the explorer link: verifying the record on-chain is the point of the page.
