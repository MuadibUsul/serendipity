# apps/

Client applications in the Serendipity monorepo. Each application is its own npm workspace
(`apps/<name>/package.json`) and communicates with `services/api` over typed, authenticated HTTP
contracts.

| Directory | Workspace             | Purpose & Stack                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mobile/` | `@serendipity/mobile` | North America English-first **One Living Card** client (React Native + Expo, `+1` US/CA default + `+86` OTP, Google Play `.aab` & iOS/Web): locked single-screen layout with 1-line AI-Agent direct onboarding (`/v1/agent/*` for Claude, ChatGPT, or OpenClaw), voice interview, editorial invitation card (`USD`/`CAD`/`CNY` AA booking & arrival check-in), and post-date Bayesian micro-reflection + mutual contact swap (`GOOGLE_PLAY_LAUNCH.md`) |
| `admin/`  | `@serendipity/admin`  | Staff-only Trust & Operations Console (Vite + strict TypeScript English SPA): RBAC-gated (`/v1/admin/*`) overview KPIs (including Bayesian Memory Vault metrics), P0/P1 safety moderation queue, active dates & partner venues with `10:00–21:30` safe-hours & public-space verification (`USD`/`CAD`/`CNY`), force-majeure 100% refunds, and CSV/JSON shift audit export                                                                              |

## Architectural Rules

- **Zero business-rule duplication (ARCH-001 §11.3):** Client apps never decide domain lifecycles,
  eligibility, consent, or refund tiers locally; they invoke `services/api` and re-hydrate canonical
  server state after every mutation.
- **Production fail-fast:** Production mobile builds require an explicit `https://`
  `EXPO_PUBLIC_API_URL` and strip all mock/sandbox shortcuts; the Admin Console defaults to relative
  `/api` (proxied by `infra/docker/admin.nginx.conf`) and blocks loopback/plaintext overrides on
  HTTPS origins.
- **Public marketing, legal & Google Play compliance pages** (`index.html`, `privacy.html`,
  `terms.html`, `support.html`, `delete-account.html`) live at repository root
  [`../website/`](../website/) and deploy as an airgapped static Nginx container.
