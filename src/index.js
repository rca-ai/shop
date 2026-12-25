const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = env.SHOP_ORIGIN || new URL(request.url).origin;
  if (origin !== allowed) return null;
  return {
    "access-control-allow-origin": allowed,
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "vary": "Origin"
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") {
      const headers = corsHeaders(request, env);
      return headers
        ? new Response(null, { status: 204, headers })
        : json({ error: "origin_not_allowed" }, 403);
    }

    if (path === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "shop-api", version: "1.00", baseCurrency: "CNY", locales: ["ko","en","th","vi","zh"] });
    }

    if (path === "/api/settings" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT key, value FROM shop_settings").all();
      const settings = Object.fromEntries((rows.results || []).map(row => [row.key, row.value]));
      return json({ settings, locales: ["ko","en","th","vi","zh"], baseCurrency: "CNY" });
    }

    if (path === "/api/categories" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT id, parent_id, name_i18n_json, slug FROM categories WHERE is_active=1 ORDER BY sort_order, slug").all();
      return json({ items: result.results || [] });
    }

    if (path === "/api/products" && request.method === "GET") {
      const locale = ["ko","en","th","vi","zh"].includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 24));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const category = url.searchParams.get("category");
      let query = `SELECT p.id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.sale_price_cny,p.discount_price_cny,p.show_sale_price,p.show_discount_price,
        CASE WHEN p.show_discount_price=1 AND p.discount_price_cny IS NOT NULL THEN p.discount_price_cny ELSE p.sale_price_cny END AS price_cny,
        p.sales_count,p.likes_count,c.slug AS category_slug,c.name_i18n_json AS category_name_i18n_json,
        (SELECT image_url FROM product_images i WHERE i.product_id=p.id ORDER BY i.is_primary DESC,i.sort_order LIMIT 1) AS image_url
        FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1`;
      const binds = [];
      if (category) { query += " AND p.category_id=?"; binds.push(category); }
      query += " ORDER BY p.is_featured DESC,p.sales_count DESC,p.created_at DESC LIMIT ? OFFSET ?";
      binds.push(limit, offset);
      const result = await env.DB.prepare(query).bind(...binds).all();
      return json({ items: (result.results || []).map(row => ({ ...row, name: parseI18n(row.name_i18n_json, locale), category_name: parseI18n(row.category_name_i18n_json, locale) })) });
    }

    // All write, authentication, checkout and administrator routes are intentionally
    // closed until secure auth, CSRF/origin checks, validation and mail delivery are configured.
    if (path.startsWith("/api/admin") || path.startsWith("/api/auth") || path.startsWith("/api/orders") || path.startsWith("/api/payments") || path.startsWith("/api/shipping")) {
      return json({ error: "not_configured", message: "This endpoint is disabled until production security and service configuration is complete." }, 503);
    }

    if (path.startsWith("/api/")) return json({ error: "not_found" }, 404);
    return env.ASSETS.fetch(request);
  }
};

function parseI18n(value, locale) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed[locale] || parsed.en || parsed.ko || "";
  } catch {
    return "";
  }
}
