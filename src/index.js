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

function cookieValue(cookie,name){const item=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));return item?item.slice(name.length+1):"";}
function randomToken(){const b=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function b64u(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function unb64u(s){const t=s.replace(/-/g,"+").replace(/_/g,"/");return Uint8Array.from(atob(t+"=".repeat((4-t.length%4)%4)),c=>c.charCodeAt(0));}
async function sha256(value){return b64u(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));}
async function hashPassword(password){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:310000,hash:"SHA-256"},key,256);
  return "pbkdf2$310000$"+b64u(salt)+"$"+b64u(bits);
}
async function verifyPassword(password,stored){
  try{
    const [scheme,iterations,salt,expected]=stored.split("$");
    if(scheme!=="pbkdf2"||!iterations||!salt||!expected)return false;
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
    const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:unb64u(salt),iterations:Number(iterations),hash:"SHA-256"},key,256));
    const actual=unb64u(expected);if(actual.length!==bits.length)return false;
    let diff=0;for(let i=0;i<bits.length;i++)diff|=bits[i]^actual[i];return diff===0;
  }catch{return false;}
}
async function getAdmin(request,env){
  const token=cookieValue(request.headers.get("Cookie")||"","shop_admin");if(!token)return null;
  const hash=await sha256(token);
  return await env.DB.prepare("SELECT u.id,u.email,u.password_hash,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='admin' LIMIT 1").bind(hash,new Date().toISOString()).first();
}
