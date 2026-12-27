# SplitVault brand and discoverability

## Positioning

**Split expenses. Stay in control.**

SplitVault is an MIT-licensed testnet research prototype for group expenses and programmable payment UX. The intended experience is for friends to fund their own shares for meals, trips and other group purchases without one friend fronting the entire bill; the existing implementation is a simulated/testnet payment prototype, not a booking system. The three product pillars are group escrow, time-buffered transfers and recurring spending caps. The local simulation needs no live wallet or funds. Live configuration targets Base Sepolia; neither a public deployment nor an independent security audit is claimed.

Use the current in-app mark (a split vault dial), not a new unrelated logo. The social preview is a brand illustration, not a screenshot or evidence of a deployed product.

| Token | Color | Meaning |
| --- | --- | --- |
| Ink | `#0f2d28` | Primary text and dark backgrounds |
| Patina | `#0e7c66` | Primary action and positive state |
| Marigold | `#f5b82e` | Pending/time-related state |
| Signal | `#d92d20` | Revocation or danger |
| Canvas | `#eef2f0` | Light background |

The source of truth is [frontend design tokens](../SplitVault/frontend/src/app/globals.css) and [Logo](../SplitVault/frontend/src/components/ui/Logo.tsx). Do not communicate state through color alone.

## Repository social preview

- [PNG, 1280 × 640](brand/social-preview.png) — upload this to GitHub's social-preview setting; no transparency is required.
- [Editable SVG](brand/social-preview.svg) — update when product pillars or branding change.

The rendering uses DejaVu Sans as a portable substitute for the app's display font. To regenerate with Inkscape:

```bash
inkscape docs/brand/social-preview.svg --export-filename=docs/brand/social-preview.png
```

Inspect the exported image at full size and at small preview size. Keep it at 1280 × 640 and below 1 MB. Follow [GitHub's social preview instructions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview).

## Maintainer-only GitHub About settings

The repository description previously used “walletless” and “gasless” without stating prerequisites. Embedded wallets are still wallets and sponsorship depends on configuration. Use this description instead:

> Testnet payment prototype for shared expenses: fund your share through group escrow, undo eligible pending transfers and cap recurring spending. Try the local simulation.

Recommended topics (copy one at a time into the About settings):

```text
web3
blockchain
payments
programmable-payments
group-payments
expense-splitting
base
base-sepolia
stablecoins
smart-contracts
solidity
foundry
escrow
embedded-wallets
privy
nextjs
typescript
fastapi
postgresql
open-source
```

These 20 topics describe the actual implementation and intended shared-expense use case. Add them using [GitHub's topic guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics). The `open-source` topic is appropriate because GitHub recognized the approved [MIT license](../LICENSE) on main at the Phase 22 baseline. Do not imply that a public deployment has been verified.

1. On the repository home page, use the gear next to **About**; replace the description and add the topics.
2. Leave **Website** empty until the hosted URL has passed the live or simulated demo acceptance checklist. A hosted simulation must be described as such.
3. In **Settings → Social preview**, upload the reviewed PNG. A file committed in the repository does not automatically change this setting.
4. Reopen the repository and verify description, topics and preview. Verify the current README in signed-out view.
5. Follow the [community growth plan](COMMUNITY_GROWTH.md); do not publish claims of security certification, guaranteed gas sponsorship, reversibility after settlement or production readiness.

Phase 22 confirmed that the current GitHub description still contained the old walletless/gasless wording, that no topics were set and that Website was empty. The reviewed PNG is 1280 × 640, 114 KB (approximately); its Git blob matches the committed asset. The current social-preview setting was not accessible. Changes to GitHub settings are a separate maintainer action; this document does not modify them.
