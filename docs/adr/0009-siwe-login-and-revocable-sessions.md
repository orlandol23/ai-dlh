# ADR-0009: Sign-In with Ethereum, server-issued nonces and revocable sessions

- **Status:** Accepted (audit decisions of 2026-09-06, master plan 0b.2, 0b.3 and C3; recorded on 2026-12-31)

## Context

The September audit found that the login nonce was made up by the browser. The server only checked that it had not seen it before, so a signature obtained elsewhere was good for one login within five minutes. It also found that `logout` did nothing: a copied token kept working for seven days.

The plan was to issue the nonce on the server first and adopt EIP-4361 later. Reviewing it before writing the code showed that the first step alone does not close the hole it was meant to close:

> A malicious site can ask our server for a nonce too. It puts that nonce in a message with our domain, shows it to the victim, and logs in with the signature.

A server cannot detect this, because the request it receives is identical to a real one. The only party that knows which site is asking for the signature is the wallet. [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) exists for that: the wallet compares the domain in the message with the site that opened the prompt.

## Decision

**Both steps ship together.**

1. `auth.getNonce` issues a random nonce for one wallet and stores it. `auth.login` accepts only a nonce that is stored, unspent, less than five minutes old and issued to the wallet that signed. One conditional `UPDATE` checks and spends it.
2. The message is EIP-4361, built with `viem/siwe`. The server accepts that one text and nothing else, instead of parsing the whole grammar.
3. `users.token_version` is copied into each session token and compared on every request. `auth.logout` raises it.
4. Both login steps have a limit per IP, because they are open to anyone and write to the database.

## What each part protects against

| Attack | Closed by |
|---|---|
| A signature is reused, or was made for a challenge we never issued | the stored nonce |
| Another site asks for a signature in our name | the wallet, because the message is EIP-4361 |
| A signature for another site is sent here | the domain and URI check |
| A token is copied from the browser | `token_version`, once the user signs out |

The second row depends on the wallet. MetaMask [shows a warning and lets the user continue](https://docs.metamask.io/metamask-connect/evm/guides/sign-data/siwe.md), so it is a strong mitigation and not a guarantee.

## Consequences

- **Signing out ends every session of the account**, on every device. A list of sessions would allow ending one at a time, at the cost of a table and a write per login. One version number is enough for this product and is also the panic button.
- **The check costs nothing extra.** The request already loads the user row.
- **Sessions that are open today keep working.** A token without a version is read as version 0, which is the column's default.
- **The old login message is refused.** The new frontend needs the new server, and a tab opened before the deploy has to be reloaded to log in.
- If the API is down when the user signs out, the token is removed from the browser but not revoked, and expires by itself.
- The login limit is in memory, like the other per-caller limits, and resets on a restart.

## Alternatives rejected

- **A nonce signed by the server instead of stored.** It saves a write, but login still needs a write to make the nonce single-use, so it only moves the state somewhere harder to read.
- **Short-lived tokens with refresh.** The better design for a larger product. It changes every request of the client, and the version check already gives immediate revocation.
