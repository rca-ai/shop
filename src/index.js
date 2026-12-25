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
      if (password.length < 6 || password.length > 128) return json({error:"password_length",message:"Password must be at least 6 characters."},400);
      if (!env.EMAIL || typeof env.EMAIL.send !== "function") return json({error:"email_service_not_configured",message:"Email delivery is not configured yet."},503);
      let user = await env.DB.prepare("SELECT id,email,email_verified_at FROM users WHERE email=? LIMIT 1").bind(email).first();
      if (user?.email_verified_at) return json({error:"email_already_registered"},409);
      const userId = user?.id || crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      if (user) {
        await env.DB.prepare("UPDATE users SET password_hash=?,name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(passwordHash,name,userId).run();
      } else {
        await env.DB.prepare("INSERT INTO users (id,email,password_hash,name,role) VALUES (?,?,?,?,'customer')").bind(userId,email,passwordHash,name).run();
      }
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6,"0");
      const verificationId = crypto.randomUUID();
      const pepper = String(env.SESSION_SECRET || "shop-email-verification");
      const tokenHash = await sha256(verificationId + ":" + code + ":" + pepper);
      await env.DB.prepare("UPDATE email_verifications SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL").bind(userId).run();
      await env.DB.prepare("INSERT INTO email_verifications (id,user_id,token_hash,expires_at,attempts) VALUES (?,?,?,?,0)").bind(verificationId,userId,tokenHash,new Date(Date.now()+10*60*1000).toISOString()).run();
      try {
        await env.EMAIL.send({
          from: String(env.EMAIL_FROM || ""),
          to: email,
          subject: "SHOP email verification code",
          text: "Your SHOP verification code is " + code + ". It expires in 10 minutes.",
          html: "<div style='font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:28px'><h2>Verify your email</h2><p>Enter this code to complete your SHOP registration:</p><div style='font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f4f4f0;text-align:center'>" + code + "</div><p>This code expires in 10 minutes. If you did not request it, ignore this email.</p></div>"
        });
      } catch (error) {
        await env.DB.prepare("UPDATE email_verifications SET used_at=CURRENT_TIMESTAMP WHERE id=?").bind(verificationId).run();
        return json({error:"email_send_failed",message:"Could not send the verification email. Check the email sending domain and EMAIL_FROM setting."},502);
      }
      return json({ok:true,verification_required:true,message:"Verification code sent."});
    }

    if (path === "/api/auth/verify-email" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const code = String(body.code || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) return json({error:"invalid_code"},400);
      const user = await env.DB.prepare("SELECT id,email_verified_at FROM users WHERE email=? AND role='customer' LIMIT 1").bind(email).first();
      if (!user) return json({error:"invalid_code"},400);
      if (user.email_verified_at) return json({ok:true,verified:true});
      const verification = await env.DB.prepare("SELECT id,token_hash,expires_at,attempts FROM email_verifications WHERE user_id=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first();
      if (!verification || new Date(verification.expires_at).getTime() < Date.now() || Number(verification.attempts||0) >= 5) return json({error:"code_expired_or_locked"},400);
      const expected = await sha256(verification.id + ":" + code + ":" + String(env.SESSION_SECRET || "shop-email-verification"));
      if (expected !== verification.token_hash) {
        await env.DB.prepare("UPDATE email_verifications SET attempts=attempts+1 WHERE id=?").bind(verification.id).run();
        return json({error:"invalid_code",message:"The verification code is incorrect."},400);
      }
      await env.DB.prepare("UPDATE users SET email_verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(user.id).run();
      await env.DB.prepare("UPDATE email_verifications SET used_at=CURRENT_TIMESTAMP WHERE id=?").bind(verification.id).run();
      return json({ok:true,verified:true,message:"Email verified. You can now sign in."});
    }

    if (path === "/api/auth/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const user = await env.DB.prepare("SELECT id,email,password_hash,email_verified_at,name FROM users WHERE email=? AND role='customer' LIMIT 1").bind(email).first();
      if (!user || !(await verifyPassword(password,user.password_hash))) return json({error:"invalid_credentials"},401);
      if (!user.email_verified_at) return json({error:"email_not_verified",message:"Please verify your email before signing in."},403);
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

    if (path === "/api/admin/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      let admin = await env.DB.prepare("SELECT id,email,password_hash,role,must_change_password FROM users WHERE email=? AND role='admin' LIMIT 1").bind(email).first();
      const configuredEmail = String(env.ADMIN_EMAIL || admin?.email || "guidrthai@gmail.com").trim().toLowerCase();
      const configuredHash = String(env.ADMIN_PASSWORD_HASH || "").trim();
      const bootstrapPassword = String(env.ADMIN_BOOTSTRAP_PASSWORD || "");
      // Preferred recovery path: a one-time plaintext bootstrap secret stored only in
      // Cloudflare Secrets. It is immediately converted to PBKDF2 and persisted in D1.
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
      if (!admin || !(await verifyPassword(password, admin.password_hash))) {
        const detail = !configuredEmail ? "admin_email_not_configured" : email !== configuredEmail ? "admin_email_secret_mismatch" : !configuredHash ? "admin_password_hash_missing" : "admin_password_hash_mismatch";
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
  return await env.DB.prepare("SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='customer' AND u.email_verified_at IS NOT NULL LIMIT 1").bind(hash,new Date().toISOString()).first();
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
