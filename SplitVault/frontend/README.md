# SplitVault frontend

Next.js 15 (App Router), TypeScript, Tailwind v4, viem and Privy. See the [root README](../README.md) for setup, Demo Mode, the deploy checklist and the component map.

```bash
cp .env.example .env.local   # optional: with no values the app runs in Demo Mode
npm install
npm run dev                  # http://localhost:3000
npm run lint
npm run build
```

Only `NEXT_PUBLIC_*` variables reach the browser. `DEMO_MERCHANT_PRIVATE_KEY` is server-only, belongs to a throwaway testnet wallet, and must never be committed.
