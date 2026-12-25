# SHOP

Global mobile-first storefront built for Cloudflare Workers + D1. This repository is deployed directly from its existing GitHub repository; do not use a Deploy to Cloudflare button, which creates a separate repository copy.

## v1.00 foundation
- Responsive public storefront with product grid, category filters, search and cart drawer
- Product detail view with configurable option choices
- Guest/member checkout entry points (UI foundation)
- Admin dashboard shell
- Five locales: ko, en, th, vi, zh
- CNY base prices with indicative currency display (rates are explicitly demo until configured)
- Worker API starter and D1 schema

## Project layout
- `public/`: customer storefront
- `admin/`: admin console
- `src/`: Cloudflare Worker API
- `locales/`: translation dictionaries
- `migrations/`: D1 migrations

## Deployment (existing repository, no R2)
1. In Cloudflare, open Workers & Pages > Create application > GitHub.
2. Select the existing repository `rca-ai/shop` (do not create or clone a repository named `shop`).
3. Set the Worker/project name to `shop` and the root directory to `/`.
4. Use an empty build command and deploy command `npm run deploy`.
5. The Wrangler configuration declares D1 binding `DB` without a fixed database ID so Cloudflare can automatically provision it. No R2 bucket is required.
6. Subsequent pushes to the connected `main` branch deploy automatically.

The deploy script applies pending remote D1 migrations to binding `DB` and then deploys the Worker. In Cloudflare's Git build settings, set the deploy command to `npm run deploy` once. After the GitHub repository is connected, each push to the configured production branch (`main`) triggers a deployment automatically; no manual deploy request is needed for normal code updates.

## Configuration
- D1 binding: `DB`; logical database name: `shop-db`
- No R2 binding. Product images use authorized external HTTPS URLs; managed uploads are not implemented.
- Worker secrets: `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, and email provider credentials.
- Set a custom domain such as `shop.example.com` after configuring the zone.

## Security and production readiness
The first commit is a functional storefront prototype and API foundation, not a live payment-ready commerce system. Email verification, password hashing/session issuance, rate limiting, payment confirmation, email delivery, live exchange-rate provider, shipping-carrier integrations and production admin provisioning must be configured and tested before accepting real orders. Never store plaintext passwords or card data.
