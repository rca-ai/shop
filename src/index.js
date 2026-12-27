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
      let query = `SELECT p.id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.description_html,p.supplier_price_cny,p.sale_price_cny,p.discount_price_cny,p.show_sale_price,p.show_discount_price,
        CASE WHEN p.show_discount_price=1 AND p.discount_price_cny IS NOT NULL THEN p.discount_price_cny ELSE p.sale_price_cny END AS price_cny,
        p.sales_count,p.likes_count,c.slug AS category_slug,c.name_i18n_json AS category_name_i18n_json,
        (SELECT image_url FROM product_images i WHERE i.product_id=p.id ORDER BY i.is_primary DESC,i.sort_order LIMIT 1) AS image_url,
        (SELECT json_group_array(image_url) FROM (SELECT image_url FROM product_images i WHERE i.product_id=p.id ORDER BY i.is_primary DESC,i.sort_order)) AS images_json,
        (SELECT json_group_array(json_object('name_i18n_json',o.name_i18n_json,'required',o.required,'values',(SELECT json_group_array(json_object('value_i18n_json',v.value_i18n_json,'price_delta_cny',v.price_delta_cny)) FROM option_values v WHERE v.option_id=o.id ORDER BY v.sort_order))) FROM product_options o WHERE o.product_id=p.id) AS options_json
        FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1`;
      const binds = [];
      if (category) { query += " AND p.category_id=?"; binds.push(category); }
      query += " ORDER BY p.is_featured DESC,p.sales_count DESC,p.created_at DESC LIMIT ? OFFSET ?";
      binds.push(limit, offset);
      const result = await env.DB.prepare(query).bind(...binds).all();
      return json({ items: (result.results || []).map(row => ({ ...row, name: parseI18n(row.name_i18n_json, locale), summary: parseI18n(row.summary_i18n_json, locale), category_name: parseI18n(row.category_name_i18n_json, locale), images: safeJsonArray(row.images_json), options: safeJsonArray(row.options_json).map(option => ({name:parseI18n(option.name_i18n_json,locale),required:!!option.required,values:(option.values||[]).map(value=>({value:parseI18n(value.value_i18n_json,locale),price_delta_cny:Number(value.price_delta_cny||0)}))})) })) });
    }

    if (path === "/api/yupoo/image" && request.method === "GET") {
      const source = url.searchParams.get("url") || "";
      let imageUrl;
      try { imageUrl = new URL(source); } catch { return new Response("invalid_image_url",{status:400}); }
      if (imageUrl.hostname !== "photo.yupoo.com" || !imageUrl.pathname.startsWith("/koreafactory/") || !/\.(?:jpg|jpeg|png|webp)$/i.test(imageUrl.pathname)) {
        return new Response("unsupported_image_url",{status:400});
      }
      const upstream = await fetch(imageUrl.toString(), {
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
          "referer": "https://koreafactory.x.yupoo.com/"
        },
        cf: { cacheTtl: 86400, cacheEverything: true }
      });
      if (!upstream.ok) return new Response("upstream_image_error",{status:502,headers:{"cache-control":"no-store"}});
      const headers = new Headers();
      headers.set("content-type",upstream.headers.get("content-type") || "image/jpeg");
      headers.set("cache-control","public, max-age=86400, s-maxage=604800");
      headers.set("x-content-type-options","nosniff");
      return new Response(upstream.body,{status:200,headers});
    }

    if (path === "/api/yupoo/resolve-image" && request.method === "GET") {
      const source = url.searchParams.get("url") || "";
      let sourceUrl;
      try { sourceUrl = new URL(source); } catch { return json({error:"invalid_source_url"},400); }
      if (sourceUrl.hostname !== "koreafactory.x.yupoo.com" || !new RegExp("^/[0-9]+$").test(sourceUrl.pathname)) return json({error:"unsupported_source_url"},400);
      const upstream = await fetch(sourceUrl.toString(), {headers:{"user-agent":"Mozilla/5.0","accept":"text/html"}});
      if (!upstream.ok) return json({error:"source_unavailable",status:upstream.status},502);
      const html = await upstream.text();
      const candidates = [...html.matchAll(/https?:[^"' <>]+/g)].map(m=>m[0].replaceAll("&amp;","&")).filter(x=>x.startsWith("https://photo.yupoo.com/koreafactory/") && /\.(?:jpg|jpeg|png|webp)(?:[?#].*)?$/i.test(x));
      const direct = candidates.find(x=>!x.includes("/square.")) || null;
      if (!direct) return json({error:"image_not_found"},404);
      return json({image_url:direct});
    }


    if (path === "/api/auth/register" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0,120);
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"invalid_email",message:"Please enter a valid email address."},400);
      if (!name) return json({error:"name_required",message:"Please enter your name."},400);
      if (password.length < 6 || password.length > 128) return json({error:"password_length",message:"Password must be at least 6 characters."},400);
      const existing = await env.DB.prepare("SELECT id,email_verified_at FROM users WHERE email=? LIMIT 1").bind(email).first();
      if (existing?.email_verified_at) return json({error:"email_already_registered",message:"This email is already registered. Please sign in."},409);
      const userId = existing?.id || crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      if (existing) {
        await env.DB.prepare("UPDATE users SET password_hash=?,name=?,email_verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='customer'").bind(passwordHash,name,userId).run();
      } else {
        await env.DB.prepare("INSERT INTO users (id,email,password_hash,name,role,email_verified_at) VALUES (?,?,?,?,'customer',CURRENT_TIMESTAMP)").bind(userId,email,passwordHash,name).run();
      }
      const token = randomToken();
      const tokenHash = await sha256(token);
      const expires = new Date(Date.now()+30*24*60*60*1000).toISOString();
      await env.DB.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(),userId,tokenHash,expires).run();
      return new Response(JSON.stringify({ok:true,user:{email,name},message:"Account created successfully."}),{status:201,headers:{...JSON_HEADERS,"set-cookie":"shop_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"}});
    }

    if (path === "/api/auth/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const user = await env.DB.prepare("SELECT id,email,password_hash,email_verified_at,name FROM users WHERE email=? AND role='customer' LIMIT 1").bind(email).first();
      if (!user || !(await verifyPassword(password,user.password_hash))) return json({error:"invalid_credentials"},401);
      const token = randomToken();
      const tokenHash = await sha256(token);
      const expires = new Date(Date.now()+30*24*60*60*1000).toISOString();
      await env.DB.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(),user.id,tokenHash,expires).run();
      return new Response(JSON.stringify({ok:true,user:{email:user.email,name:user.name}}),{status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"}});
    }

    if (path === "/api/auth/me" && request.method === "GET") {
      const user = await getCustomer(request,env);
      if (!user) return json({error:"unauthorized"},401);
      return json({ok:true,user:{email:user.email,name:user.name}});
    }

    if (path === "/api/auth/logout" && request.method === "POST") {
      const token = cookieValue(request.headers.get("Cookie")||"","shop_session");
      if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
      return new Response(JSON.stringify({ok:true}),{status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"}});
    }

    if (path === "/api/admin/overview" && request.method === "GET") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const [productCounts,memberCount,orderCounts,productRows,memberRows,orderRows] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active FROM products").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE role='customer'").first(),
        env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN payment_status='unpaid' THEN 1 ELSE 0 END) AS pending FROM orders").first(),
        env.DB.prepare("SELECT p.id,p.slug,p.name_i18n_json,p.is_active,p.created_at,c.name_i18n_json AS category_name_i18n_json FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.created_at DESC,p.slug LIMIT 100").all(),
        env.DB.prepare("SELECT id,email,name,email_verified_at,created_at FROM users WHERE role='customer' ORDER BY created_at DESC LIMIT 100").all(),
        env.DB.prepare("SELECT id,order_number,status,payment_status,total_cny,created_at FROM orders ORDER BY created_at DESC LIMIT 100").all()
      ]);
      return json({
        ok:true,
        counts:{products:Number(productCounts?.total||0),active_products:Number(productCounts?.active||0),members:Number(memberCount?.total||0),orders:Number(orderCounts?.total||0),pending_payments:Number(orderCounts?.pending||0)},
        products:(productRows.results||[]).map(row=>({id:row.id,slug:row.slug,name:parseI18n(row.name_i18n_json,"ko"),category:parseI18n(row.category_name_i18n_json,"ko"),is_active:!!row.is_active,created_at:row.created_at})),
        members:memberRows.results||[],
        orders:orderRows.results||[]
      });
    }

    if (path === "/api/admin/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      let admin = await env.DB.prepare("SELECT id,email,password_hash,role,must_change_password FROM users WHERE email=? AND role='admin' LIMIT 1").bind(email).first();
      const configuredEmail = String(env.ADMIN_EMAIL || "guidrthai@gmail.com").trim().toLowerCase();
      const configuredHash = String(env.ADMIN_PASSWORD_HASH || "").trim();
      // Accept the documented bootstrap secret name and the two earlier shortened
      // names used in setup attempts. The secret is hashed and persisted in D1.
      const bootstrapPassword = String(env.ADMIN_BOOTSTRAP_PASSWORD || env.ADMIN_BOOTSTRAP_PASS || env.ADMIN_BOOTSTRAP_PASSW || "");
      const dbPasswordMatch = !!admin && await verifyPassword(password, admin.password_hash);
      const hashBootstrapMatch = email === configuredEmail && !!configuredHash && await verifyPassword(password, configuredHash);
      const plainBootstrapMatch = email === configuredEmail && !!bootstrapPassword && password === bootstrapPassword;
      if (hashBootstrapMatch || plainBootstrapMatch) {
        const nextHash = hashBootstrapMatch ? configuredHash : await hashPassword(password);
        if (admin) {
          await env.DB.prepare("UPDATE users SET password_hash=?,must_change_password=1,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(nextHash,admin.id).run();
          admin = {...admin,password_hash:nextHash,must_change_password:1};
        } else {
          const id = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO users (id,email,password_hash,name,role,must_change_password) VALUES (?,?,?,'Store Administrator','admin',1)").bind(id,email,nextHash).run();
          admin = {id,email,password_hash:nextHash,role:"admin",must_change_password:1};
        }
        await env.DB.prepare("INSERT OR IGNORE INTO shop_settings (key,value) VALUES ('admin_bootstrap_completed','1')").run();
      }
      // A persisted D1 admin hash remains valid even if the Cloudflare hash secret
      // was later removed or rotated. The secret is only needed for first bootstrap.
      const validAdminPassword = dbPasswordMatch || hashBootstrapMatch || plainBootstrapMatch;
      if (!admin || !validAdminPassword) {
        // Keep the diagnostic aligned with the checks actually performed.
        // An existing D1 account can authenticate with its own stored hash;
        // this failure does not prove ADMIN_PASSWORD_HASH itself is wrong.
        const detail = email !== configuredEmail ? "admin_email_secret_mismatch"
          : !admin && !configuredHash && !bootstrapPassword ? "admin_bootstrap_password_missing"
          : !admin && !configuredHash ? "admin_password_hash_missing"
          : !admin ? "admin_bootstrap_password_invalid"
          : "admin_password_verification_failed";
        return json({ error: "invalid_credentials", detail }, 401);
      }
      const token = randomToken();
      const tokenHash = await sha256(token);
      const expires = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(),admin.id,tokenHash,expires).run();
      return new Response(JSON.stringify({ ok:true, must_change_password:!!admin.must_change_password }), {status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_admin="+token+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800"}});
    }
    if (path === "/api/admin/me" && request.method === "GET") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      return json({ok:true,email:admin.email,must_change_password:!!admin.must_change_password});
    }
    if (path === "/api/admin/change-password" && request.method === "POST") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const body = await request.json().catch(() => ({}));
      if (!(await verifyPassword(String(body.current_password||""),admin.password_hash))) return json({error:"current_password_incorrect"},400);
      const next=String(body.new_password||"");
      if(next.length<12) return json({error:"password_too_short",message:"Use at least 12 characters."},400);
      await env.DB.prepare("UPDATE users SET password_hash=?,must_change_password=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(await hashPassword(next),admin.id).run();
      return json({ok:true});
    }
    if (path === "/api/admin/logout" && request.method === "POST") {
      const token=cookieValue(request.headers.get("Cookie")||"","shop_admin");
      if(token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
      return new Response(JSON.stringify({ok:true}),{status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_admin=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"}});
    }
    if (path.startsWith("/api/admin")) return json({error:"not_found"},404);
    if (path.startsWith("/api/orders") || path.startsWith("/api/payments") || path.startsWith("/api/shipping")) {
      return json({ error: "not_configured", message: "This endpoint is disabled until its production service is configured." }, 503);
    }

    if (path.startsWith("/api/")) return json({ error: "not_found" }, 404);
    return env.ASSETS.fetch(request);
  }
};

function safeJsonArray(value){try{const parsed=JSON.parse(value||"[]");return Array.isArray(parsed)?parsed:[];}catch{return [];}}

function parseI18n(value, locale) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed[locale] || parsed.en || parsed.ko || "";
  } catch {
    return "";
  }
}

async function getCustomer(request,env){
  const token=cookieValue(request.headers.get("Cookie")||"","shop_session");
  if(!token)return null;
  const hash=await sha256(token);
  return await env.DB.prepare("SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='customer' LIMIT 1").bind(hash,new Date().toISOString()).first();
}
function cookieValue(cookie,name){const item=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));return item?item.slice(name.length+1):"";}
function randomToken(){const b=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function b64u(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function unb64u(s){const t=s.replace(/-/g,"+").replace(/_/g,"/");return Uint8Array.from(atob(t+"=".repeat((4-t.length%4)%4)),c=>c.charCodeAt(0));}
async function sha256(value){return b64u(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));}
async function hashPassword(password){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  // Cloudflare Workers WebCrypto rejects PBKDF2 iteration counts above 100,000.
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:100000,hash:"SHA-256"},key,256);
  return "pbkdf2$100000$"+b64u(salt)+"$"+b64u(bits);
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
