# Cloudflare deployment (without R2)

## 1. Create isolated resources
Create a new D1 database named `shop-db`. This setup does not use or require an R2 bucket. Do not reuse MaShop or BigBlueTV resources.

## 2. Configure the Worker
The Worker uses the D1 binding `DB`. The Deploy to Cloudflare setup flow should create and connect the D1 database. No `r2_buckets` binding is declared in `wrangler.toml`.

## 3. Apply D1 migrations
The deploy script applies migrations to the remote D1 database before deploying the Worker:
```sh
npm install
npm run deploy
```
The migration inserts sample catalog rows and DEMO exchange rates. Replace rates with a trusted provider before showing prices as current.

## 4. Custom hostname
In Cloudflare Workers & Pages, open the `shop` Worker > Settings > Domains & Routes > Add Custom Domain, then enter `shop.your-domain.example`. The zone must be active in the same Cloudflare account. Do not guess or use a domain that is not controlled by the store operator.

## 5. Before production
- Configure administrator bootstrap and secure login, email verification and password reset.
- Configure a transactional email provider and sender-domain authentication (SPF/DKIM/DMARC).
- Configure a reputable exchange-rate provider and cache/rate limits.
- Configure approved shipping provider integrations and validate tracking responses.
- Add country-specific shipping zones, tax/duty disclosures, returns policy and privacy terms.
- Review HTML sanitization, authorization, CSRF/origin protection, rate limits, audit logs and backups.
- Test guest order lookup with email + high-entropy password; avoid exposing whether an email or order exists.
- Configure a custom domain and HTTPS, then perform mobile and security testing.

Product images currently use authorized external HTTPS image URLs. If you later need managed image uploads, R2 can be added as a separate feature and binding.

The UI and sample catalog are a prototype. Payment capture, order persistence, member authentication, guest lookup and shipping updates are not enabled by this foundation commit. Bank transfer/QR is a manual payment workflow; never mark paid automatically based solely on customer submission.
