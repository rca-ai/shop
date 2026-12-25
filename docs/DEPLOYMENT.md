# Cloudflare deployment (existing GitHub repository, without R2)

## 1. Connect the existing repository
In Cloudflare, open Workers & Pages > Create application > GitHub and select the existing `rca-ai/shop` repository. Do not use a Deploy to Cloudflare button: that workflow clones the source into a new GitHub repository and conflicts with the existing `shop` repository name.

Set Worker name to `shop`, root directory to `/`, leave Build command empty, and set Deploy command to `npm run deploy`.

## 2. Resources
The Worker declares D1 binding `DB` and logical database name `shop-db`, with no fixed database ID. Cloudflare/Wrangler can automatically provision the D1 resource when deploying a binding without a resource ID. This setup does not declare or require an R2 bucket.

The deploy script deploys the Worker first and then applies migrations to the remote D1 binding. Confirm that the D1 database is created and migrations complete in the Cloudflare deployment logs.

## 3. Automatic deployment
After connecting the repository, pushes to the configured production branch (normally `main`) trigger automatic builds and deployments.

## 4. Custom hostname
In Cloudflare Workers & Pages, open the `shop` Worker > Settings > Domains & Routes > Add Custom Domain, then enter `shop.your-domain.example`. The zone must be active in the same Cloudflare account.

## 5. Before production
- Configure administrator bootstrap and secure login, email verification and password reset.
- Configure a transactional email provider and sender-domain authentication (SPF/DKIM/DMARC).
- Configure a reputable exchange-rate provider and cache/rate limits.
- Configure approved shipping provider integrations and validate tracking responses.
- Add country-specific shipping zones, tax/duty disclosures, returns policy and privacy terms.
- Review HTML sanitization, authorization, CSRF/origin protection, rate limits, audit logs and backups.
- Test guest order lookup with email + high-entropy password; avoid exposing whether an email or order exists.
- Configure a custom domain and HTTPS, then perform mobile and security testing.

Product images currently use authorized external HTTPS image URLs. R2 can be added later as a separate feature if managed image uploads are needed.

The UI and sample catalog are a prototype. Payment capture, order persistence, member authentication, guest lookup and shipping updates are not enabled by this foundation commit. Bank transfer/QR is a manual payment workflow; never mark paid automatically based solely on customer submission.
