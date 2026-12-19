# BlindCross

**Two-sided confidential call auction on Zama fhEVM + ERC-7984 — encrypted orders, one uniform clearing price — live on BSC Testnet.**

> BNB Privacy Hackathon · Zama track · built Dec 2026 · testnet-only, unaudited hackathon project.

## What is BlindCross?

BlindCross is a call-auction protocol where **every order — side, price tick, size — is encrypted end to end**. Orders are submitted as ciphertext, the smart contract clears them homomorphically **without ever seeing the plaintext**, and a single uniform clearing price is published for all filled orders. Nobody — not other bidders, not searchers, not the contract itself — can read a bid before the auction result is public.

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

1. **Sealed orders.** Buy and sell orders are encrypted **in the browser** (Zama SDK) and submitted as encrypted handles with input proofs. The contract stores ciphertext only — side, tick, and size are never plaintext on-chain.
2. **Homomorphic clearing.** Orders accumulate into per-tick buy/sell volume buckets. Clearing runs over the encrypted aggregates and produces a **single uniform clearing price** — every filled order trades at that one price (call-auction semantics, not first-price).
3. **Reveal after the window — aggregates only.** When the bidding window ends, the contract makes the **bucket-level clearing inputs** (aggregated demand/supply per tick) publicly decryptable. **Individual orders are never revealed** — not before, during, or after the auction.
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
                                      orders stay sealed forever)
                                    finalizeClearing: KMS proof verified
                                      on-chain → clearing recomputed in
                                      plaintext → uniform price public
                                    claimOrder: settlement vs sealed balances

 Confidential ERC-7984 tokens:      cUSDCMock (underlying) + ACME wrapper —
                                    confidential balances, operator-approved
                                    transfers (session must be an approved
                                    operator on every token traded)
```

- **Contracts** — Solidity 0.8.27 + Foundry (`via_ir`): `BlindCrossSession.sol` (auction lifecycle + FHE clearing), `ConfidentialAssetToken.sol` (ERC-7984 wrapper), `ZamaBscConfig` (coprocessor / protocol IDs for chain 97). Test suite: 40/40 green (`forge test`).
- **Frontend** — React 18 + Vite 5 + Tailwind + motion; wallet-mode over injected EIP-1193 (MetaMask etc.); client-side encryption via `@zama-fhe/sdk`; reduced-motion-aware animations.

## Contracts — deploy #3 (BSC Testnet, chain 97)

| Contract | Address |
|---|---|
| `BlindCrossSession` (auction) | `0x13d43886bd06b54178945347e1f3292addb173cb` |
| `ACME` (confidential ERC-7984 token) | `0x9b328332f48d097d09009125648c470d515aad74` |
| `cUSDCMock` (underlying asset) | `0xbD875FBC6048461f703691793049Da082CeF9e78` |

Browse any of them at `https://testnet.bscscan.com/address/<address>`.

## Run it

**Prerequisites:** Foundry (`forge` / `cast`), Node.js, and — for deploying or running the on-chain scripts — a funded deployer key on BSC Testnet.

```bash
# 1) Environment (gitignored; chmod 600; never commit)
#    app/.env must define:
#      PRIVATE_KEY=<deployer private key>
#      DEPLOYER_ADDRESS=<deployer address>

# 2) Contracts
cd app
forge test          # 40/40 passing
forge build

# 3) Frontend (no keys needed — contract addresses ship in
#    src/lib/deployments.json; testnet relayers are keyless via SDK presets)
cd frontend
npm install
npm run dev         # http://localhost:5173 → connect an injected wallet
npm run build       # production bundle in dist/
```

On-chain demo/lifecycle scripts live in `scripts/` (see each script header for its key-file requirements); `wallet-lifecycle.mjs` drives fund → open → order → close → finalize → claim and supports resuming an existing session via a `SID` env var.

## Demo flow (UI)

1. **Connect** an injected wallet (EIP-1193) — the app shows your public address and sealed (encrypted) balances as status, never as fabricated numbers.
2. **Load or open a session** — the session card shows phase, tick ladder, order count, and the window countdown.
3. **Submit a sealed order** — the form shows "what the chain sees": encrypted handles only (side / tick / size as ciphertext + input proof). The app ensures ERC-7984 operator approval on both tokens before submitting.
4. **After the window closes** — close the session, finalize clearing: the per-tick bucket ladder is revealed (aggregates only) and the uniform clearing price becomes public and independently recomputable.
5. **Claim** — filled orders settle against your confidential balances.

## Verified on-chain run (demo-wallet lifecycle, 19 Dec 2026)

Full lifecycle on BSC Testnet with demo wallet `0xd93Fc6A422a1f7959843b04469956C6dbbb5AB13` (session #8: one BUY order, tick 5, 10 lots):

| Step | Tx |
|---|---|
| openSession | `0x7fcdd793d7fb607d9593666bbdaac18ca4e315aaeef80a297e5bffa9a9d6da1e` |
| setOperator (ACME) | `0x952b10d4346a82ae37de3eef408b41bd0909ecdcdebd1b6b12aadd11e8b77f24` |
| setOperator (cUSDC) | `0x45d665748ebb29df8164d56cc781aa085f6113cc5a08549c34bfea828b20b168` |
| submitOrder (encrypted) | `0x0b3b48fe1ba09f2ee0c27a4b37ba0b34e4f6e9afe0f76a3effba5dc912529c07` |
| closeSession | `0xcc66d9dedfbcec4b72ab54dc186486a738d89ddf5ac1e06699771d522b0c2aa9` |
| finalizeClearing | `0xc2a336b0a7e1e7d39455a5d2c067c2dbd93b78604379a9e287c96a26c81a2035` |
| claimOrder | `0x4d41f0d0597f3f09f7f5fea3cb43558d36c3d3579ab7f470a1c9fa84d4d3d393` |

All seven receipts return `status=1`; the session ended in phase `3`. Clearing cross-check passed: an independently recomputed result equals the on-chain result (`t*=0 · price=1000000 · bpsBuy=0 · bpsSell=0 · vol=0` — a one-sided book does not cross, so no fills; two-sided clearing with real fills is covered by the Foundry suite). Every hash opens at `https://testnet.bscscan.com/tx/<hash>`.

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