# BlindCross

**Two-sided confidential call auction on Zama fhEVM + ERC-7984 — encrypted orders, one uniform clearing price — live on BSC Testnet.**

> BNB Privacy Hackathon · Zama track · built Dec 2026 · testnet-only, unaudited hackathon project.

## Zama track

> **Deployment #5 contracts are live on BSC Testnet (chain 97). This source targets #5; check the address before using a hosted build.** Evidence, addresses and hashes live in the sections below; nothing here is a mainnet claim.

### Use Case

A large limit order can reveal a trader’s intent before it executes. BlindCross batches both sides of the market and clears eligible volume at one price, without showing a live depth chart to competing traders.

### Confidentiality Design

Side, tick and size are encrypted per order. The public sees transaction timing, maker addresses, and — on the upgraded contract — the `OrderCancelled` metadata: session ID, order ID and maker. After close only per-tick buy and sell totals are released; a thin bucket can still expose a single participant’s contribution. The KMS proof authenticates those totals and the contract computes the price from them.

Accounting is per session: encrypted buckets, escrow and residuals are scoped to one session ID rather than pooled by token pair.

### Functionality

During the open window a maker may cancel, up to two cancellations per maker per session. Each new submission consumes a slot from a 50-slot lifetime budget, and cancelled or replaced orders keep theirs, so resubmission can exhaust capacity. **Edit is not atomic:** confirm the cancellation, then submit a replacement — a rejected signature, a closed window or a full book leaves the maker without an order. Cancelled orders cannot be claimed. Approvals may require separate transactions.

Settlement uses the exact ratio of matched volume to eligible demand on each side. Credits round down and debits round up in the smallest token units. Published basis points summarize the ratio; they do not determine payouts. Claim order does not change the calculation.

### UX

Choose a price in **Overview** to prefill **Orders**. Use **Shield** for token operations. **Demo Controls** (mobile: **Sandbox**) are separate from trading. Simulated depth is not the live book, and a claimed order is not necessarily a fill. Run the updated UI locally using the instructions below.

### Mainnet Readiness

**Testnet mock assets only.** After settlement, only the creator can sweep that session’s residual, once. The cancellation limit applies per address, not per person. One address can use at most three slots per session, but multiple wallets can still exhaust capacity.

Lifecycle evidence on #5, session #1: submit → cancel → resubmit as a sell-only book, zero matched volume, then claim and sweep succeeded; a duplicate sweep was rejected in `eth_call`. Contract suite: 55 tests pass.

Before mainnet, review escrow solvency, token compatibility, order-slot exhaustion, rounding, maximum-grid HCU/gas and KMS liveness independently.

## What is BlindCross?

BlindCross encrypts side, price tick and size in the browser. The contract accumulates encrypted totals by tick. After close, it verifies a KMS decryption proof and computes one uniform price from the **plaintext aggregates**. Individual ciphertexts are not published as plaintext, but sparse totals and public metadata can still reveal trading intent.

## The problem: a visible bid is an attack surface

On a transparent order book, your intent becomes public information the moment you submit it:

- **Front-running / sandwich attacks** — bots read your pending swap, trade ahead of it to move price against you, and profit from your slippage. (ESMA, Jul 2025: sandwich-bot volume is *growing* on BNB Chain.)
- **Last-second sniping** — bids dropped in the final seconds, when no other participant can react.
- **Bid conditioning / collusion** — bidders read each other's bids and shade their own to win cheap.
- **Shill bidding** — insiders pump the price with fake visible bids.
- **Spoofing / wash trading** — fake depth and fake volume paint a misleading book (the Sarao / Flash-Crash pattern).

Every one of these requires the same precondition: **seeing orders before they execute.**

## The solution: a sealed, two-sided call auction

BlindCross removes the precondition:

1. **Sealed orders.** Buy and sell orders are encrypted **in the browser** (Zama SDK) and submitted as encrypted handles with input proofs. The contract stores individual side, tick and size as encrypted handles, not plaintext fields. Public totals may still reveal their values.
2. **Homomorphic accumulation.** Each order updates encrypted buy and sell buckets across the tick grid. Clearing is computed from the verified aggregates after close.
3. **Reveal after the window — aggregates only.** When the bidding window ends, the contract makes the **bucket-level clearing inputs** (aggregated demand/supply per tick) publicly decryptable. The protocol does not request public decryption of individual orders. A bucket containing just one order can expose its size.
4. **Publicly verifiable settlement.** Finalization verifies the KMS decryption proof on-chain (`FHE.checkSignatures`) and recomputes the clearing in plaintext from the verified inputs — anyone can check the math. Filled orders then settle against confidential ERC-7984 balances.

## Architecture

```
 Browser (Zama SDK)                 On-chain — BSC Testnet, chain 97
 ─────────────────────              ─────────────────────────────────
 encrypt side/tick/size      →      submitOrder: euint/ebool handles stored;
                                    volume accumulates into per-tick buckets
                                    (FHE.add on ciphertext)
                                    ── window ends ──
                                    closeSession: bucket handles become
                                      publicly decryptable (clearing inputs
                                      only, AFTER bidding closed; individual
                                      handles stay encrypted)
                                    finalizeClearing: KMS proof verified
                                      on-chain → clearing recomputed in
                                      plaintext → uniform price public
                                    claimOrder: settlement vs sealed balances

 Confidential ERC-7984 tokens:      cUSDCMock (cash) + ACME mock token —
                                    confidential balances, operator-approved
                                    transfers (session must be an approved
                                    operator on every token traded)
```

- **Contracts** — Solidity 0.8.27 + Foundry (`via_ir`): `BlindCrossSession.sol` (auction lifecycle + FHE clearing), `ConfidentialAssetToken.sol` (ERC-7984 wrapper), `ZamaBscConfig` (coprocessor / protocol IDs for chain 97). Test suite: 55/55 green (`forge test`).
- **Frontend** — React 18 + Vite 5 + Tailwind + motion; wallet-mode over injected EIP-1193 (MetaMask etc.); client-side encryption via `@zama-fhe/sdk`; reduced-motion-aware animations.

## Contracts — deployment #6 (BSC Testnet, chain 97)

| Contract | Address |
|---|---|
| BlindCrossSession | [`0x3b49E1D94e551f617f76F8B08Ddfd16a2b0DD1A7`](https://testnet.bscscan.com/address/0x3b49E1D94e551f617f76F8B08Ddfd16a2b0DD1A7) |
| ACME (confidential test asset) | [`0x1DcEAC5fD8A563fC400932d36524EccDB5992d3f`](https://testnet.bscscan.com/address/0x1DcEAC5fD8A563fC400932d36524EccDB5992d3f) |
| cUSDCMock (confidential cash) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| USDCMock (underlying) | [`0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc`](https://testnet.bscscan.com/address/0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc) |

Deployment #5 is superseded (session `0x7f3E9c5AC2C3c61aD1Bb3b7609D7C7b5fce776A9`, ACME `0xD1394af00b1238BfE27E892c46B01cC3575505Bb`). Its source, receipts and verifier are at commit `60fd1ce3e5298e6495e7ab384bbbe2249e249f80`. The Sandbox keeps the separate #3 dataset.

## Run it

**Prerequisites:** Foundry (`forge` / `cast`), Node.js, and — for deploying or running the on-chain scripts — a funded deployer key on BSC Testnet.

```bash
# 1) Environment (gitignored; chmod 600; never commit)
#    app/.env must define:
#      PRIVATE_KEY=<deployer private key>
#      DEPLOYER_ADDRESS=<deployer address>

# 2) Contracts
cd app
forge test          # 55/55 passing
forge build

# 3) Frontend (no keys needed — contract addresses ship in
#    src/lib/deployments.json; testnet relayers are keyless via SDK presets)
cd frontend
npm install
npm run dev         # http://localhost:5173 → connect an injected wallet
npm run build       # production bundle in dist/
```

On-chain demo/lifecycle scripts live in `scripts/` (see each script header for its key-file requirements); `wallet-lifecycle.mjs` drives fund → open → order → close → finalize → claim and supports resuming an existing session via a `SID` env var.

### Local wallet and release tools

The optional bridge and wallet lifecycle accept `KEYFILE` pointing to a restricted demo key file outside the checkout (default: `/home/boa/blindcross/.demo-wallet.key`). Use a disposable testnet wallet. Set `BRIDGE_TOKEN` or copy the one-time startup token privately. Send `Authorization: Bearer <token>` on every POST to `/rpc`. The default browser origins are localhost and 127.0.0.1 on Vite ports 5173 and 4173. Destinations default to the four contracts above. Comma-separated `ALLOWED_ORIGINS` and `ALLOWED_TX_TO` replace those lists. Native value is refused by default (`BRIDGE_MAX_VALUE_WEI`, default 0); a raised cap still requires the amount plus worst-case gas to fit the wallet balance. Request bodies are capped at 64 KiB and `GET /addr` requires an allowed browser origin. Only trust clients you would let sign transactions. Run `node --test scripts/demo-wallet-bridge.test.mjs frontend/test/auction.test.mjs` with both dependency trees installed.

The release run used `node --env-file=.env scripts/lifecycle-deploy6.mjs` with the ACME owner as maker, not the bridge wallet. **This broadcasts on chain 97**, grants ten-minute operator approvals and saves a per-contract journal in `cache/`. The runner needs Linux `flock` and Node with file flush support. Keep the journal to resume the same run; do not clear the cache or run `forge clean` mid-run. If a pending hash cannot be confirmed, reconcile it with the sender nonce on-chain before doing anything else. Test recovery offline with `node --test scripts/lifecycle-deploy6.test.mjs`. For read-only checks use the verifier below instead.

## Demo flow (local UI)

1. Open **Demo Controls** or **Sandbox** for the historical example. Check which session and deployment you are viewing.
2. Connect a test wallet on chain 97. Load a session in **Overview** and check its window and token pair.
3. Use **Shield** to fund the cash leg. Select a tick, switch to **Orders**, review the encrypted preview and submit. Cancel/Edit require the upgraded contract.
4. After expiry, close the session and finalize from the aggregate proof. Claim non-cancelled orders after clearing, including refunds on unfilled orders.

## Verified on-chain run — deployment #6, 20 Dec 2026

Session **#1** opened for two minutes. Order **#0** was cancelled and **#1** was submitted by the same maker. After close, the verified aggregates showed only one sell lot at tick 3. With no buyer, matched volume was zero. The replacement was claimed, the session settled and the creator swept once. A second sweep reverted with `AlreadySwept` in a read-only call; there is no second sweep transaction. The two-creator isolation and third-cancellation rejection are Foundry tests, not additional live transactions.

All receipts below returned status **1**. Hashes are displayed as 64 hex digits without the `0x` prefix. The block column provides a second route to each transaction. For RPC use, prepend `0x` as in `scripts/verify-deploy6.mjs`.

| Action | BscScan block | Transaction hash |
|---|---:|---|
| Deploy ACME | [149565206](https://testnet.bscscan.com/txs?block=149565206) | [`c193776a0498d970f1197236cb8d3cc36b043b962f1db16676d118383da13ceb`](https://testnet.bscscan.com/tx/c193776a0498d970f1197236cb8d3cc36b043b962f1db16676d118383da13ceb) |
| Deploy BlindCrossSession | [149565226](https://testnet.bscscan.com/txs?block=149565226) | [`c247e082d0ff3fbc0b856c43babc2cdd22265dd479f8edc3546da320f03131ca`](https://testnet.bscscan.com/tx/c247e082d0ff3fbc0b856c43babc2cdd22265dd479f8edc3546da320f03131ca) |
| Mint test ACME | [149565388](https://testnet.bscscan.com/txs?block=149565388) | [`4b2814790abe0cc234a681888a8019d4093c4397deb73458f4e023811bc22311`](https://testnet.bscscan.com/tx/4b2814790abe0cc234a681888a8019d4093c4397deb73458f4e023811bc22311) |
| Open session #1 | [149565393](https://testnet.bscscan.com/txs?block=149565393) | [`62870816e7608f6af200b2ca64d33b1754ae4e21207386c2bff4121f631e45fc`](https://testnet.bscscan.com/tx/62870816e7608f6af200b2ca64d33b1754ae4e21207386c2bff4121f631e45fc) |
| Set ACME operator | [149565398](https://testnet.bscscan.com/txs?block=149565398) | [`5979b61848484348316be630edbf42ae367a49095945807041b172a0245eaa41`](https://testnet.bscscan.com/tx/5979b61848484348316be630edbf42ae367a49095945807041b172a0245eaa41) |
| Set cUSDCMock operator | [149565403](https://testnet.bscscan.com/txs?block=149565403) | [`9fd02f8a55bc5bb0dedecc0bb9b883fd6e906315e9bca4491883bf47c11b4181`](https://testnet.bscscan.com/tx/9fd02f8a55bc5bb0dedecc0bb9b883fd6e906315e9bca4491883bf47c11b4181) |
| Submit order #0 | [149565409](https://testnet.bscscan.com/txs?block=149565409) | [`0bcc51f50efafe94cf57c6bec703496eba8e4bf7f8ed7b307ef1708f63355e5a`](https://testnet.bscscan.com/tx/0bcc51f50efafe94cf57c6bec703496eba8e4bf7f8ed7b307ef1708f63355e5a) |
| Cancel order #0 | [149565414](https://testnet.bscscan.com/txs?block=149565414) | [`b6224695b41fe789f5dbeac64f1a489f5df6146bba86f8f6e7c761bcfa00f858`](https://testnet.bscscan.com/tx/b6224695b41fe789f5dbeac64f1a489f5df6146bba86f8f6e7c761bcfa00f858) |
| Submit replacement #1 | [149565420](https://testnet.bscscan.com/txs?block=149565420) | [`12df452aaf582c0abefe8706d513df9eb8689e55860e09993103bbb5a45517fe`](https://testnet.bscscan.com/tx/12df452aaf582c0abefe8706d513df9eb8689e55860e09993103bbb5a45517fe) |
| Close | [149565673](https://testnet.bscscan.com/txs?block=149565673) | [`a7e5198c219391e6e5d0521ba7296fdd7c7df845b5f01c0ddb203a68ff0ac92a`](https://testnet.bscscan.com/tx/a7e5198c219391e6e5d0521ba7296fdd7c7df845b5f01c0ddb203a68ff0ac92a) |
| Finalize clearing | [149565692](https://testnet.bscscan.com/txs?block=149565692) | [`9f899f856d94aed6fba1c0a5d457863ab41aa2400a66bd8b5b7a14b6a81b839f`](https://testnet.bscscan.com/tx/9f899f856d94aed6fba1c0a5d457863ab41aa2400a66bd8b5b7a14b6a81b839f) |
| Claim order #1 | [149565697](https://testnet.bscscan.com/txs?block=149565697) | [`be13775d0812477c984225a0b79923d109adec4a8c96d2fe254614eff7f806c1`](https://testnet.bscscan.com/tx/be13775d0812477c984225a0b79923d109adec4a8c96d2fe254614eff7f806c1) |
| Sweep residual | [149565789](https://testnet.bscscan.com/txs?block=149565789) | [`4b240b1268ea4aeaaa5ed001bc26992ea6627ccd1251935c8905b2aed5e2a542`](https://testnet.bscscan.com/tx/4b240b1268ea4aeaaa5ed001bc26992ea6627ccd1251935c8905b2aed5e2a542) |

From the repository root, run `npm ci`, `forge build` and `node scripts/verify-deploy6.mjs` to check the compiled runtime bytecode, deployment files, README references, receipts, events and settled state. No signer is required for this check. The Sandbox archive is from deployment #3, not evidence for #6.

## Threat model summary

BlindCross neutralizes attacks whose precondition is **visible order detail**:

| Attack | BlindCross position |
|---|---|
| Sandwich / front-running order detail | Side, tick, size are ciphertext until clearing — no amount/price in the mempool to sandwich |
| Last-look / last-second sniping | Sealed bids; the bucket reveal happens only **after** the window ends (`WindowNotEnded` guard) |
| Bid conditioning / collusion | An encrypted bid cannot be conditioned on another bid |
| Spoofing / fake depth | Per-order depth is never exposed; only the aggregate per-tick ladder, and only post-window (code-verified: public decryption applies to buckets, never to individual orders) |
| Shill bidding | Sealed + uniform clearing removes visible-bid pumping — **but** fake orders from an insider can still move the clearing result (honest limit) |

### Capacity, permissions and lifecycle

Unfunded orders silently contribute zero rather than reverting and disclosing funding status. They still consume slots. With `MAX_CANCELS_PER_MAKER = 2`, a maker can submit, cancel, resubmit, cancel and submit again. **17 zero-balance Sybil addresses can exhaust `MAX_ORDERS = 50`** at three slots each. Before mainnet, consider an allowlist, a per-order bond or fee, or a higher gas-tested cap. A larger cap only raises the cost of exhaustion.

ACME checks the caller’s ciphertext permissions independently of operator approval. The external `cUSDCMock` ACL is a dependency outside this repository; neither external mock was changed. The UI’s `2n ** 48n - 1n` operator expiry is for testnet convenience only. Use short expirations and revoke unused approvals in production.

An empty session can close but remains `Closed`: `finalizeClearing` reverts with `SessionEmpty()`. There are no orders to claim or deposits to return. This is distinct from a nonempty book with zero matched volume.

### Six honest limits

1. **Session timing and participant addresses are visible** — that is exactly the outsider view; BlindCross seals order *contents*, not existence.
2. **Confidentiality ≠ anonymity** — addresses are public on-chain; only order details are sealed.
3. **Security depends on the coprocessor / KMS** (Zama) — FHE correctness is delegated to Zama's infrastructure.
4. **Relayer availability is a dependency** — the shared testnet relayer means retries; it is not a consensus property.
5. **Testnet ≠ mainnet security** — this deployment runs on BSC Testnet; FHEVM mainnet availability is per-chain and dated.
6. **BSC private order flow** — the mempool is not the only surface; transaction *timing and participation* remain observable.

## Attribution

Built on **Zama fhEVM** (protocol and SDK `@zama-fhe/sdk`) and **ERC-7984** confidential tokens; tooling: Foundry, React / Vite / Tailwind. Hackathon project for the BNB Privacy Hackathon (Zama track) — not audited, testnet-only, no warranty.