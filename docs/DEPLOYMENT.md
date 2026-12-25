# Cloudflare deployment

## 1. Create isolated resources
Create a new D1 database named `shop-db` and an R2 bucket named `shop-storage`. Do not reuse MaShop or BigBlueTV resources.

## 2. Configure the Worker
Replace `REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID` in `wrangler.toml` with the new database UUID. Confirm the R2 bucket name matches the created bucket.

## 3. Apply D1 migrations
```sh
npm install
npx wrangler d1 migrations apply shop-db --remote
```
The second migration inserts sample catalog rows and DEMO exchange rates. Replace rates with a trusted provider before showing prices as current.

## 4. Deploy
```sh
npm run deploy
```

## 5. Custom hostname
In Cloudflare Workers & Pages, open the `shop` Worker > Settings > Domains & Routes > Add Custom Domain, then enter `shop.your-domain.example`. The zone must be active in the same Cloudflare account. Do not guess or use a domain that is not controlled by the store operator.

## 6. Before production
- Configure administrator bootstrap and secure login, email verification and password reset.
- Configure a transactional email provider and sender-domain authentication (SPF/DKIM/DMARC).
- Configure a reputable exchange-rate provider and cache/rate limits.
- Configure approved shipping provider integrations and validate tracking responses.
- Add country-specific shipping zones, tax/duty disclosures, returns policy and privacy terms.
- Review HTML sanitization, authorization, CSRF/origin protection, rate limits, audit logs and backups.
- Test guest order lookup with email + high-entropy password; avoid exposing whether an email or order exists.
- Configure a custom domain and HTTPS, then perform mobile and security testing.

The UI and sample catalog are a prototype. Payment capture, order persistence, member authentication, guest lookup and shipping updates are not enabled by this foundation commit. Bank transfer/QR is a manual payment workflow; never mark paid automatically based solely on customer submission.
