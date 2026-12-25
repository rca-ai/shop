# SHOP

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/rca-ai/shop)

> Deploy provisions the configured D1 database and publishes the Worker. This starter intentionally does not require an R2 bucket; product images can use authorized external HTTPS image URLs.

Global mobile-first storefront built for Cloudflare Workers + D1.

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

## Local development
1. Install Wrangler: `npm install`
2. Configure the D1 database ID in `wrangler.toml`.
3. Apply schema: `npx wrangler d1 migrations apply DB --local`
4. Run: `npm run dev`

## Deployment
**Deploy to Cloudflare:** use the Deploy to Cloudflare button above and authorize your Cloudflare account. Confirm the Worker name `shop` and D1 database `shop-db`. No R2 bucket should be requested by this R2-free configuration. Cloudflare Workers Builds can also connect this repository and deploy on each push.

**Manual CLI deployment:** configure the real D1 database ID in `wrangler.toml`, authenticate Wrangler with the intended Cloudflare account, then run:

`npm run deploy`

### Required Cloudflare configuration
- D1 database binding: `DB`
- Worker secrets: `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, and email provider credentials
- Product images: use authorized external HTTPS image URLs for now; R2 uploads are not implemented.
- Set a custom domain such as `shop.example.com` after configuring the zone.

## Security and production readiness
The first commit is a functional storefront prototype and API foundation, not a live payment-ready commerce system. Email verification, password hashing/session issuance, rate limiting, payment confirmation, email delivery, live exchange-rate provider, shipping-carrier integrations and production admin provisioning must be configured and tested before accepting real orders. Never store plaintext passwords or card data.
