# BlindCross

**Two-sided confidential call auction on Zama fhEVM + ERC-7984 — encrypted orders, one uniform clearing price — live on BSC Testnet.**

> BNB Privacy Hackathon · Zama track · built Dec 2026 · testnet-only, unaudited hackathon project.

## Zama track

> **Deployment #4 contracts are live on BSC Testnet (chain 97). This source targets #4; check the address before using a hosted build.** Evidence, addresses and hashes live in the sections below; nothing here is a mainnet claim.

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

Lifecycle evidence on #4, session #1: submit → cancel → resubmit as a sell-only book, zero matched volume, then claim and sweep succeeded; a duplicate sweep was rejected in `eth_call`. Contract suite: 48 tests pass.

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

- **Contracts** — Solidity 0.8.27 + Foundry (`via_ir`): `BlindCrossSession.sol` (auction lifecycle + FHE clearing), `ConfidentialAssetToken.sol` (ERC-7984 wrapper), `ZamaBscConfig` (coprocessor / protocol IDs for chain 97). Test suite: 48/48 green (`forge test`).
- **Frontend** — React 18 + Vite 5 + Tailwind + motion; wallet-mode over injected EIP-1193 (MetaMask etc.); client-side encryption via `@zama-fhe/sdk`; reduced-motion-aware animations.

## Contracts — deployment #4 (BSC Testnet, chain 97)

| Contract | Address |
|---|---|
| BlindCrossSession | [`0x9CC84EEe67cA4aBA53D672403c00d209ea79A9ad`](https://testnet.bscscan.com/address/0x9CC84EEe67cA4aBA53D672403c00d209ea79A9ad) |
| ACME (confidential test asset) | [`0x41fF848B175AC8D12646AE32D2353189198B5127`](https://testnet.bscscan.com/address/0x41fF848B175AC8D12646AE32D2353189198B5127) |
| cUSDCMock (confidential cash) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| USDCMock (underlying) | [`0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc`](https://testnet.bscscan.com/address/0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc) |

## Run it

**Prerequisites:** Foundry (`forge` / `cast`), Node.js, and — for deploying or running the on-chain scripts — a funded deployer key on BSC Testnet.

```bash
# 1) Environment (gitignored; chmod 600; never commit)
#    app/.env must define:
#      PRIVATE_KEY=<deployer private key>
#      DEPLOYER_ADDRESS=<deployer address>

# 2) Contracts
cd app
forge test          # 48/48 passing
forge build

# 3) Frontend (no keys needed — contract addresses ship in
#    src/lib/deployments.json; testnet relayers are keyless via SDK presets)
cd frontend
npm install
npm run dev         # http://localhost:5173 → connect an injected wallet
npm run build       # production bundle in dist/
```

On-chain demo/lifecycle scripts live in `scripts/` (see each script header for its key-file requirements); `wallet-lifecycle.mjs` drives fund → open → order → close → finalize → claim and supports resuming an existing session via a `SID` env var.

## Demo flow (local UI)

1. Open **Demo Controls** or **Sandbox** for the historical example. Check which session and deployment you are viewing.
2. Connect a test wallet on chain 97. Load a session in **Overview** and check its window and token pair.
3. Use **Shield** to fund the cash leg. Select a tick, switch to **Orders**, review the encrypted preview and submit. Cancel/Edit require the upgraded contract.
4. After expiry, close the session and finalize from the aggregate proof. Claim non-cancelled orders after clearing, including refunds on unfilled orders.

## Verified on-chain run — deployment #4, 20 Dec 2026

Session **#1** opened for two minutes. Order **#0** was cancelled and **#1** was submitted by the same maker. After close, the verified aggregates showed only one sell lot at tick 3. With no buyer, matched volume was zero. The replacement was claimed, the session settled and the creator swept once. A second sweep reverted with `AlreadySwept` in a read-only call; there is no second sweep transaction. The two-creator isolation and third-cancellation rejection are Foundry tests, not additional live transactions.

All receipts below returned status **1**. Hashes are displayed as 64 hex digits without the `0x` prefix. The block column provides a second route to each transaction. For RPC use, prepend `0x` as in `scripts/verify-deploy4.mjs`.

| Action | BscScan block | Transaction hash |
|---|---:|---|
| Deploy ACME | [149497908](https://testnet.bscscan.com/txs?block=149497908) | [`70d682cd1c53081c9cad172a9a582ae47f0ae9f382e30baa4861dde24f317f4b`](https://testnet.bscscan.com/tx/70d682cd1c53081c9cad172a9a582ae47f0ae9f382e30baa4861dde24f317f4b) |
| Deploy BlindCrossSession | [149497920](https://testnet.bscscan.com/txs?block=149497920) | [`40ff236d6a5c194501c1b0bae3d00318999602c08353cd0333b6ca1901ba826c`](https://testnet.bscscan.com/tx/40ff236d6a5c194501c1b0bae3d00318999602c08353cd0333b6ca1901ba826c) |
| Mint test ACME | [149497996](https://testnet.bscscan.com/txs?block=149497996) | [`13466e064d42feb792b1857d90450f7f42658183941b8a02fc073a0d71b8b2f7`](https://testnet.bscscan.com/tx/13466e064d42feb792b1857d90450f7f42658183941b8a02fc073a0d71b8b2f7) |
| Set ACME operator | [149498002](https://testnet.bscscan.com/txs?block=149498002) | [`d412c2147d307ad3db5099c34f825e734ee4bf96d18aa00d062115d208783a71`](https://testnet.bscscan.com/tx/d412c2147d307ad3db5099c34f825e734ee4bf96d18aa00d062115d208783a71) |
| Set cUSDCMock operator | [149498007](https://testnet.bscscan.com/txs?block=149498007) | [`5074f7ebcfa1a6b44ce7ac01cb56af2a25b92ab611f0339b6d84cfb8e62329e4`](https://testnet.bscscan.com/tx/5074f7ebcfa1a6b44ce7ac01cb56af2a25b92ab611f0339b6d84cfb8e62329e4) |
| Open session #1 | [149498012](https://testnet.bscscan.com/txs?block=149498012) | [`a536a1e1c0a6ac935323daddc4d906be4d7c60ecfef3366359b6744a50867b6b`](https://testnet.bscscan.com/tx/a536a1e1c0a6ac935323daddc4d906be4d7c60ecfef3366359b6744a50867b6b) |
| Submit order #0 | [149498018](https://testnet.bscscan.com/txs?block=149498018) | [`120e071b71b8ebaf75627ba0d351ac16c55b51c5859b3b644d109d23ed22f65f`](https://testnet.bscscan.com/tx/120e071b71b8ebaf75627ba0d351ac16c55b51c5859b3b644d109d23ed22f65f) |
| Cancel order #0 | [149498024](https://testnet.bscscan.com/txs?block=149498024) | [`3652f4e84ca7fad14d38862a991ad3c55feaa522de497494de412a5c20a582b0`](https://testnet.bscscan.com/tx/3652f4e84ca7fad14d38862a991ad3c55feaa522de497494de412a5c20a582b0) |
| Submit replacement #1 | [149498029](https://testnet.bscscan.com/txs?block=149498029) | [`8c68faa454cc7729c64ef87445529d78af30e3084adeb1092640f249bc077425`](https://testnet.bscscan.com/tx/8c68faa454cc7729c64ef87445529d78af30e3084adeb1092640f249bc077425) |
| Close | [149498289](https://testnet.bscscan.com/txs?block=149498289) | [`d808a6de4f05f003adb2e2514ec6ab7cf389e763859f2aee12a1a3a5ad1c891e`](https://testnet.bscscan.com/tx/d808a6de4f05f003adb2e2514ec6ab7cf389e763859f2aee12a1a3a5ad1c891e) |
| Finalize clearing | [149498306](https://testnet.bscscan.com/txs?block=149498306) | [`7d10fcb06908146cc127ab86c0ae9cab6dde0405a023425317ed287e3bdde50f`](https://testnet.bscscan.com/tx/7d10fcb06908146cc127ab86c0ae9cab6dde0405a023425317ed287e3bdde50f) |
| Claim order #1 | [149498312](https://testnet.bscscan.com/txs?block=149498312) | [`2f5ef3777a3499979d063314477f4c5d44f9e7f4b5d676602a1706aea5eb3a76`](https://testnet.bscscan.com/tx/2f5ef3777a3499979d063314477f4c5d44f9e7f4b5d676602a1706aea5eb3a76) |
| Sweep residual | [149498321](https://testnet.bscscan.com/txs?block=149498321) | [`3e21703e05b11a60b9d9c8b8e2bf850968320977017ee1c4193ff2e9f979f7cd`](https://testnet.bscscan.com/tx/3e21703e05b11a60b9d9c8b8e2bf850968320977017ee1c4193ff2e9f979f7cd) |

From the repository root, run `npm ci`, `forge build` and `node scripts/verify-deploy4.mjs` to check the compiled runtime bytecode, deployment files, README references, receipts, events and settled state. No signer is required for this check. The Sandbox archive is from deployment #3, not evidence for #4.

## Threat model summary

BlindCross neutralizes attacks whose precondition is **visible order detail**:

| Attack | BlindCross position |
|---|---|
| Sandwich / front-running order detail | Side, tick, size are ciphertext until clearing — no amount/price in the mempool to sandwich |
| Last-look / last-second sniping | Sealed bids; the bucket reveal happens only **after** the window ends (`WindowNotEnded` guard) |
| Bid conditioning / collusion | An encrypted bid cannot be conditioned on another bid |
| Spoofing / fake depth | Per-order depth is never exposed; only the aggregate per-tick ladder, and only post-window (code-verified: public decryption applies to buckets, never to individual orders) |
| Shill bidding | Sealed + uniform clearing removes visible-bid pumping — **but** fake orders from an insider can still move the clearing result (honest limit) |

### Six honest limits

1. **Session timing and participant addresses are visible** — that is exactly the outsider view; BlindCross seals order *contents*, not existence.
2. **Confidentiality ≠ anonymity** — addresses are public on-chain; only order details are sealed.
3. **Security depends on the coprocessor / KMS** (Zama) — FHE correctness is delegated to Zama's infrastructure.
4. **Relayer availability is a dependency** — the shared testnet relayer means retries; it is not a consensus property.
5. **Testnet ≠ mainnet security** — this deployment runs on BSC Testnet; FHEVM mainnet availability is per-chain and dated.
6. **BSC private order flow** — the mempool is not the only surface; transaction *timing and participation* remain observable.

## Attribution

Built on **Zama fhEVM** (protocol and SDK `@zama-fhe/sdk`) and **ERC-7984** confidential tokens; tooling: Foundry, React / Vite / Tailwind. Hackathon project for the BNB Privacy Hackathon (Zama track) — not audited, testnet-only, no warranty.