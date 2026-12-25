# SHOP

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/rca-ai/shop)

> Cloudflare deployment is initiated by the account owner. The deploy flow provisions the configured D1/R2 resources where supported, then publishes the Worker. Review the resource names and permissions before confirming.

Global mobile-first storefront built for Cloudflare Workers + D1 + R2.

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
2. Configure D1 database ID and R2 bucket in `wrangler.toml`.
3. Apply schema: `npx wrangler d1 migrations apply shop-db --local`
4. Run: `npm run dev`

## Deployment
**Fastest preview:** use the Deploy to Cloudflare button above and authorize your Cloudflare account. Confirm the Worker name `shop`, D1 database `shop-db`, and R2 bucket `shop-storage` during resource provisioning. Cloudflare Workers Builds can also connect this repository and deploy on each push.

**Manual CLI deployment:** configure a real D1 database ID in `wrangler.toml`, create the R2 bucket, authenticate Wrangler with the intended Cloudflare account, apply migrations, then run:
`npm run deploy`

### Required Cloudflare configuration
- D1 database binding: `DB`
- R2 bucket binding: `MEDIA`
- Worker secrets: `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, and email provider credentials
- Set a custom domain such as `shop.example.com` after configuring the zone.

## Security and production readiness
The first commit is a functional storefront prototype and API foundation, not a live payment-ready commerce system. Email verification, password hashing/session issuance, rate limiting, payment confirmation, email delivery, live exchange-rate provider, shipping-carrier integrations and production admin provisioning must be configured and tested before accepting real orders. Never store plaintext passwords or card data.
