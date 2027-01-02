const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SUPPORTED_LOCALES = ["ko","en","th","vi","zh"];
const MEMBER_TIERS = ["regular","silver","gold","vip"];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function withD1ReadMetric(response, result) {
  const rowsRead = result?.meta?.rows_read;
  if (Number.isFinite(Number(rowsRead))) response.headers.set("x-shop-d1-rows-read", String(rowsRead));
  return response;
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const ttl = publicApiCacheTtl(request.method, url.pathname);
    if (ttl > 0 && typeof caches !== "undefined" && caches.default) {
      const cache = caches.default;
      const key = new Request(url.toString(), { method: "GET" });
      try {
        const cached = await cache.match(key);
        if (cached) {
          const storedAt = Number(cached.headers.get("x-shop-cache-stored-at") || 0);
          if (storedAt > 0 && Date.now() - storedAt < ttl * 1000) {
            const headers = new Headers(cached.headers);
            headers.set("x-shop-cache", "HIT");
            headers.set("x-shop-cache-age", String(Math.floor((Date.now() - storedAt) / 1000)));
            return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
          }
          await cache.delete(key);
        }
      } catch (error) {
        console.warn("Public API cache read skipped", error);
      }
      const response = await handleShopRequest(request, env);
      if (response.status === 200 && !response.headers.has("set-cookie")) {
        const headers = new Headers(response.headers);
        headers.set("cache-control", "public, max-age=" + ttl);
        headers.set("x-shop-cache-stored-at", String(Date.now()));
        const stored = new Response(response.clone().body, { status: response.status, statusText: response.statusText, headers });
        const put = cache.put(key, stored).catch(error => console.warn("Public API cache write skipped", error));
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put);
        else await put;
      }
      const headers = new Headers(response.headers);
      headers.set("x-shop-cache", "MISS");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    return handleShopRequest(request, env);
  }
};

function publicApiCacheTtl(method, path) {
  if (method !== "GET") return 0;
  if (path === "/api/products") return 60;
  if (path === "/api/categories" || path === "/api/home-layout") return 120;
  if (path === "/api/settings" || path === "/api/payment-methods") return 300;
  return 0;
}

async function handleShopRequest(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") {
      const headers = corsHeaders(request, env);
      return headers
        ? new Response(null, { status: 204, headers })
        : json({ error: "origin_not_allowed" }, 403);
    }

    if (path.startsWith("/api/admin/") && !["/api/admin/login","/api/admin/logout","/api/admin/me","/api/admin/change-password"].includes(path)) {
      const admin=await getAdmin(request,env);
      if(!admin)return json({error:"unauthorized"},401);
      const required=adminPermissionForPath(path);
      if(required==="staff"&&admin.admin_level!=="super_admin")return json({error:"forbidden",required_permission:"super_admin"},403);
      const permissions=safeJsonArray(admin.admin_permissions_json);
      if(admin.admin_level!=="admin"&&!permissions.includes("all")&&!permissions.includes(required))return json({error:"forbidden",required_permission:required},403);
    }

    if (path === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "shop-api", version: "1.00", baseCurrency: "CNY", locales: ["ko","en","th","vi","zh"] });
    }


    if(path==="/api/storefront-config"&&request.method==="GET"){const rows=await env.DB.prepare("SELECT key,value FROM shop_settings WHERE key IN ('storefront_branding','shipping_page','storefront_currency_settings')").all();const s=Object.fromEntries((rows.results||[]).map(r=>[r.key,parseJsonObject(r.value)]));const baseRates={CNY:1,KRW:200,USD:0.14,THB:5,VND:3600};const markup=Math.max(50,Math.min(200,Number(s.storefront_currency_settings?.markup_percent)||100));return json({branding:s.storefront_branding||{},shipping:s.shipping_page||{},currency_settings:{base_currency:"CNY",base_rates:baseRates,markup_percent:markup,effective_rates:Object.fromEntries(Object.entries(baseRates).map(([code,rate])=>[code,rate*markup/100]))}});}
    if(path==="/api/shipping-info"&&request.method==="GET"){const row=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='shipping_page' LIMIT 1").first();return json(parseJsonObject(row?.value)||{});}
    if (path === "/api/settings" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT key, value FROM shop_settings").all();
      const settings = Object.fromEntries((rows.results || []).map(row => [row.key, row.value]));
      return json({ settings, locales: ["ko","en","th","vi","zh"], baseCurrency: "CNY" });
    }

    if(path==="/api/payment-methods"&&request.method==="GET"){
      const result=await env.DB.prepare("SELECT id,method_type,label,bank_name,account_number,account_holder,qr_image_url,instructions_html,currency FROM payment_methods WHERE is_active=1 ORDER BY sort_order,label").all();
      return json({items:result.results||[]});
    }

    if(path==="/api/admin/payment-methods"){
      if(request.method==="GET"){
        const result=await env.DB.prepare("SELECT id,method_type,label,bank_name,account_number,account_holder,qr_image_url,instructions_html,currency,is_active,sort_order,created_at FROM payment_methods ORDER BY sort_order,label").all();
        return json({items:result.results||[]});
      }
      if(request.method!=="POST"&&request.method!=="PUT"&&request.method!=="DELETE")return json({error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>({}));
      if(request.method==="DELETE"){
        const id=String(url.searchParams.get("id")||body.id||"");if(!id)return json({error:"payment_method_id_required"},400);
        await env.DB.prepare("UPDATE payment_methods SET is_active=0 WHERE id=?").bind(id).run();return json({ok:true});
      }
      const methodType=String(body.method_type||"");const label=String(body.label||"").trim().slice(0,120);const currency=String(body.currency||"CNY").toUpperCase();
      if(!["bank_transfer","qr"].includes(methodType)||!label||!["CNY","KRW","USD","THB","VND"].includes(currency))return json({error:"invalid_payment_method"},400);
      const values={methodType,label,bankName:String(body.bank_name||"").trim().slice(0,120)||null,accountNumber:String(body.account_number||"").trim().slice(0,120)||null,accountHolder:String(body.account_holder||"").trim().slice(0,120)||null,qrImageUrl:String(body.qr_image_url||"").trim().slice(0,700000)||null,instructions:String(body.instructions_html||"").slice(0,5000),currency,active:body.is_active===false?0:1,sort:Math.max(0,Math.trunc(Number(body.sort_order)||0))};
      if(request.method==="POST"){
        const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO payment_methods (id,method_type,label,bank_name,account_number,account_holder,qr_image_url,instructions_html,currency,is_active,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id,values.methodType,values.label,values.bankName,values.accountNumber,values.accountHolder,values.qrImageUrl,values.instructions,values.currency,values.active,values.sort).run();return json({ok:true,id},201);
      }
      const id=String(body.id||"");if(!id)return json({error:"payment_method_id_required"},400);
      await env.DB.prepare("UPDATE payment_methods SET method_type=?,label=?,bank_name=?,account_number=?,account_holder=?,qr_image_url=?,instructions_html=?,currency=?,is_active=?,sort_order=? WHERE id=?").bind(values.methodType,values.label,values.bankName,values.accountNumber,values.accountHolder,values.qrImageUrl,values.instructions,values.currency,values.active,values.sort,id).run();return json({ok:true});
    }

    if (path === "/api/categories" && request.method === "GET") {
      const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
      const result = await env.DB.prepare("SELECT id, parent_id, name_i18n_json, slug FROM categories WHERE is_active=1 ORDER BY sort_order, slug").all();
      return withD1ReadMetric(json({ items: (result.results || []).map(row => ({...row, name: parseI18n(row.name_i18n_json, locale)})) }), result);
    }

    if (path === "/api/home-layout" && request.method === "GET") {
      const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
      try{const result = await env.DB.prepare("SELECT h.section_key,h.title_i18n_json,h.sort_order,s.settings_json,(SELECT value FROM shop_settings WHERE key='homepage_footer' LIMIT 1) AS footer_json FROM homepage_sections h LEFT JOIN homepage_section_settings s ON s.section_key=h.section_key WHERE h.is_active=1 ORDER BY h.sort_order,h.section_key").all();return withD1ReadMetric(json({items:(result.results||[]).map(row=>({key:row.section_key,title:parseI18n(row.title_i18n_json,locale),sort_order:row.sort_order,...parseJsonObject(row.settings_json)})),footer:parseJsonObject(result.results?.[0]?.footer_json)}),result);}
      catch(error){if(!String(error?.message||error).includes("homepage_section_settings"))throw error;const result=await env.DB.prepare("SELECT section_key,title_i18n_json,sort_order FROM homepage_sections WHERE is_active=1 ORDER BY sort_order,section_key").all();return json({items:(result.results||[]).map(row=>({key:row.section_key,title:parseI18n(row.title_i18n_json,locale),sort_order:row.sort_order}))});}
    }

    if (path === "/api/diagnostics/catalog" && request.method === "GET") {
      try {
        const counts=await env.DB.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END),0) AS active FROM products").first();
        const sample=await env.DB.prepare("SELECT id,is_active FROM products WHERE id=? LIMIT 1").bind("yf-267914888").first();
        return json({ok:true,database:"readable",total_products:Number(counts?.total||0),active_products:Number(counts?.active||0),sample_product_found:!!sample,sample_product_active:sample?!!sample.is_active:null});
      } catch(error) {
        const message=String(error?.message||error).toLowerCase();
        let code="d1_read_failed";
        if(message.includes("daily row read limit")) code="daily_read_quota";
        else if(message.includes("daily row write limit")) code="daily_write_quota";
        else if(message.includes("exceeded maximum db size")||message.includes("maximum db size")) code="database_storage_full";
        else if(message.includes("maximum account storage limit")) code="account_storage_full";
        else if(message.includes("overloaded")||message.includes("too many resources")||message.includes("too many requests")) code="d1_overloaded";
        else if(message.includes("exceeded its cpu time limit")) code="d1_cpu_limit";
        else if(message.includes("exceeded its memory limit")) code="d1_memory_limit";
        else if(message.includes("maximum response size limit")) code="query_response_too_large";
        else if(message.includes("no such table")||message.includes("no such column")) code="schema_mismatch";
        else if(message.includes("limit")||message.includes("exceed")) code="d1_other_limit";
        console.error("Catalog diagnostics failed",error);
        return json({ok:false,database:"unavailable",code},503);
      }
    }
    if (path === "/api/products" && request.method === "GET") {
      const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
      const productId = url.searchParams.get("id");
      const category = url.searchParams.get("category");
      const baseSelect = "SELECT p.id,p.category_id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.description_html,p.description_i18n_json,p.supplier_price_cny,p.sale_price_cny,p.discount_price_cny,p.show_sale_price,p.show_discount_price,p.sales_count,p.likes_count,c.slug AS category_slug,c.name_i18n_json AS category_name_i18n_json FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1";
      const mapProduct = (row, images=[], options=[]) => {
        const koreanSummary=parseI18n(row.summary_i18n_json,"ko");
        const derivedSupplierPrice=extractKoreanShippingPrice(koreanSummary);
        const effectiveSalePrice=row.sale_price_cny??(derivedSupplierPrice===null?null:derivedSupplierPrice*2);
        const effectivePrice=row.show_discount_price&&row.discount_price_cny!==null?row.discount_price_cny:(row.show_sale_price?effectiveSalePrice:null);
        return {...row,supplier_price_cny:row.supplier_price_cny??derivedSupplierPrice,sale_price_cny:effectiveSalePrice,price_cny:effectivePrice,name:parseI18nExactLocale(row.name_i18n_json,locale)||parseI18nExactLocale(row.name_i18n_json,"ko")||row.slug,summary:parseI18nExactLocale(row.summary_i18n_json,locale)||parseI18nExactLocale(row.summary_i18n_json,"ko"),description_html:parseI18nExactLocale(row.description_i18n_json,locale)||parseI18nExactLocale(row.description_i18n_json,"ko")||row.description_html||"",category_name:parseI18n(row.category_name_i18n_json,locale),image_url:images[0]||null,images,options};
      };
      if (productId) {
        const row=await env.DB.prepare(baseSelect+" AND p.id=? LIMIT 1").bind(productId).first();
        if(!row)return json({items:[]});
        const [imageRows,optionRows]=await Promise.all([
          env.DB.prepare("SELECT image_url FROM product_images WHERE product_id=? ORDER BY is_primary DESC,sort_order ASC").bind(productId).all(),
          env.DB.prepare("SELECT o.id,o.name_i18n_json,o.required,v.value_i18n_json,v.price_delta_cny FROM product_options o LEFT JOIN option_values v ON v.option_id=o.id WHERE o.product_id=? ORDER BY o.sort_order,v.sort_order").bind(productId).all()
        ]);
        const grouped=new Map();
        for(const option of optionRows.results||[]){
          if(!grouped.has(option.id))grouped.set(option.id,{name:parseI18nExactLocale(option.name_i18n_json,locale)||parseI18nExactLocale(option.name_i18n_json,"ko"),required:!!option.required,values:[]});
          if(option.value_i18n_json!==null)grouped.get(option.id).values.push({value:parseI18nExactLocale(option.value_i18n_json,locale)||parseI18nExactLocale(option.value_i18n_json,"ko"),price_delta_cny:Number(option.price_delta_cny||0)});
        }
        const images=(imageRows.results||[]).map(item=>item.image_url).filter(Boolean);
        return json({items:[mapProduct(row,images,[...grouped.values()])]});
      }
      const limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit"))||24));
      const offset=Math.max(0,Number(url.searchParams.get("offset"))||0);
      const sort=url.searchParams.get("sort")==="likes"?"p.likes_count DESC,p.created_at DESC":"p.is_featured DESC,p.sales_count DESC,p.created_at DESC";
      let query="WITH ranked_images AS (SELECT product_id,image_url,ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY is_primary DESC,sort_order ASC) AS rn FROM product_images) SELECT p.id,p.category_id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.description_html,p.description_i18n_json,p.supplier_price_cny,p.sale_price_cny,p.discount_price_cny,p.show_sale_price,p.show_discount_price,p.sales_count,p.likes_count,c.slug AS category_slug,c.name_i18n_json AS category_name_i18n_json,ri.image_url FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN ranked_images ri ON ri.product_id=p.id AND ri.rn=1 WHERE p.is_active=1";
      const binds=[];
      if(category){query+=" AND p.category_id=?";binds.push(category);}
      const search=String(url.searchParams.get("q")||"").trim().slice(0,100);
      if(search){const pattern="%"+search.toLowerCase()+"%";query+=" AND (LOWER(COALESCE(NULLIF(json_extract(p.name_i18n_json,'$.'||?),''),json_extract(p.name_i18n_json,'$.en'),json_extract(p.name_i18n_json,'$.ko'),'')) LIKE ? OR LOWER(COALESCE(NULLIF(json_extract(p.summary_i18n_json,'$.'||?),''),json_extract(p.summary_i18n_json,'$.en'),json_extract(p.summary_i18n_json,'$.ko'),'')) LIKE ? OR LOWER(COALESCE(NULLIF(json_extract(p.description_i18n_json,'$.'||?),''),json_extract(p.description_i18n_json,'$.en'),json_extract(p.description_i18n_json,'$.ko'),p.description_html,'')) LIKE ? OR LOWER(p.slug) LIKE ? OR LOWER(COALESCE(NULLIF(json_extract(c.name_i18n_json,'$.'||?),''),json_extract(c.name_i18n_json,'$.en'),json_extract(c.name_i18n_json,'$.ko'),'')) LIKE ? OR EXISTS (SELECT 1 FROM product_options po JOIN option_values ov ON ov.option_id=po.id WHERE po.product_id=p.id AND LOWER(COALESCE(NULLIF(json_extract(ov.value_i18n_json,'$.'||?),''),json_extract(ov.value_i18n_json,'$.en'),json_extract(ov.value_i18n_json,'$.ko'),'')) LIKE ?))";binds.push(locale,pattern,locale,pattern,locale,pattern,pattern,locale,pattern,locale,pattern);}
      query+=" ORDER BY "+sort+" LIMIT ? OFFSET ?";binds.push(limit,offset);
      const result=await env.DB.prepare(query).bind(...binds).all();
      return withD1ReadMetric(json({items:(result.results||[]).map(row=>mapProduct(row,row.image_url?[row.image_url]:[],[]))}),result);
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

    if (path === "/api/admin/yupoo/check" && request.method === "POST") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const response = await fetch("https://koreafactory.x.yupoo.com/", {headers:{"user-agent":"Mozilla/5.0","accept":"text/html"}});
      if (!response.ok) return json({error:"supplier_unavailable",status:response.status},502);
      const html = await response.text();
      const links = new Map();
      for (const match of html.matchAll(/<a\b[^>]*href=["'](?:https?:\/\/koreafactory\.x\.yupoo\.com)?\/(?:albums\/)?(\d+)(?:\?[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const id=match[1], title=match[2].replace(/<[^>]*>/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();
        if (title && !links.has(id)) links.set(id,title.slice(0,240));
      }
      const existing = await env.DB.prepare("SELECT slug FROM products WHERE slug LIKE 'yf-%'").all();
      const known = new Set((existing.results||[]).map(row=>row.slug.replace(/^yf-/,"")));
      return json({items:[...links].filter(([id])=>!known.has(id)).map(([id,title])=>({id,title,url:`https://koreafactory.x.yupoo.com/albums/${id}`})), checked:links.size});
    }

    if (path === "/api/admin/translate" && request.method === "POST") {
      const admin=await getAdmin(request,env);
      if(!admin)return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));
      const source=SUPPORTED_LOCALES.includes(body.source)?body.source:"ko";
      const target=String(body.target||"");
      const input=String(body.text||"").trim().slice(0,5000);
      const requested=String(body.provider||"auto").toLowerCase();
      const allowed=["auto","cloudflare","cloudflare-sealion","google-cloud","google","deepl","mymemory","libretranslate"];
      if(!input||!SUPPORTED_LOCALES.includes(target)||target===source||!allowed.includes(requested))return json({error:"invalid_translation_request"},400);
      const aiNames={ko:"korean",en:"english",th:"thai",vi:"vietnamese",zh:"chinese"};
      const deeplCodes={ko:"KO",en:"EN",th:"TH",vi:"VI",zh:"ZH"};
      const isGood=(value,sourceText)=>{
        const s=String(value||"").replace(/<[^>]*>/g," ").replace(/&nbsp;/gi," ").replace(/\s+/g," ").trim();
        if(!s||s.length<Math.min(2,String(sourceText||"").length*.08))return false;
        const compact=s.replace(/[^\p{L}\p{N}]/gu,""),sourceCompact=String(sourceText||"").replace(/[^\p{L}\p{N}]/gu,"");
        const repeat=/([\p{L}\p{N}]{10,50})\1{2,}/u.exec(compact);
        if(repeat&&repeat[0].length>36&&!sourceCompact.includes(repeat[1]))return false;
        const letters=(s.match(/[\p{L}]/gu)||[]).length;
        if(target==="th"&&letters>=28&&(s.match(/[\u0E00-\u0E7F]/g)||[]).length<Math.max(4,letters*.08))return false;
        if(target==="zh"&&letters>=24&&(s.match(/[\u3400-\u9FFF]/g)||[]).length<Math.max(3,letters*.08))return false;
        if(target==="vi"&&letters>=30&&(s.match(/[\uAC00-\uD7AF]/g)||[]).length>Math.max(8,letters*.3))return false;
        return true;
      };
      const chunks=[];let remaining=input;
      while(remaining.length>450){let cut=remaining.lastIndexOf(" ",450);if(cut<180)cut=450;chunks.push(remaining.slice(0,cut));remaining=remaining.slice(cut);}
      if(remaining)chunks.push(remaining);
      const providerErrors={};const autoOrder=["cloudflare","cloudflare-sealion","google-cloud","deepl","google"];const order=requested==="auto"?autoOrder:[requested,...autoOrder.filter(x=>x!==requested),...["mymemory","libretranslate"].filter(x=>x!==requested)];
      for(const provider of order){
        if(provider==="google-cloud"&&!env.GOOGLE_TRANSLATE_API_KEY){providerErrors["google-cloud"]="GOOGLE_TRANSLATE_API_KEY not configured";continue;}
        if(provider==="deepl"&&!env.DEEPL_AUTH_KEY){providerErrors.deepl="DEEPL_AUTH_KEY not configured";continue;}
        if((provider==="cloudflare"||provider==="cloudflare-sealion")&&(!env.AI||typeof env.AI.run!=="function")){providerErrors.cloudflare="Workers AI binding unavailable";continue;}
        try{
          const translatedParts=[];
          for(const chunk of chunks){
            let translated="";
            if(provider==="cloudflare"){
              let last="";
              for(let attempt=0;attempt<2;attempt++){try{const result=await env.AI.run("@cf/meta/m2m100-1.2b",{text:chunk,source_lang:aiNames[source]||source,target_lang:aiNames[target]||target});translated=String(result?.translated_text||result?.translation||"").trim();if(!translated)throw Error("Workers AI empty response");break;}catch(e){last=String(e?.message||e);if(attempt===0)await new Promise(resolve=>setTimeout(resolve,700));}}
              if(!translated)throw Error(last||"Workers AI unavailable");
            }else if(provider==="cloudflare-sealion"){
              const languageNames={ko:"Korean",en:"English",th:"Thai",vi:"Vietnamese",zh:"Simplified Chinese"};
              const result=await env.AI.run("@cf/aisingapore/gemma-sea-lion-v4-27b-it",{messages:[
                {role:"system",content:"You are a professional ecommerce translator. Translate faithfully from "+languageNames[source]+" into "+languageNames[target]+". Preserve product names, brands, model numbers, HTML entities and punctuation. Do not summarize, add facts, repeat phrases, or explain. Return only translated text."},
                {role:"user",content:chunk}
              ],max_tokens:1200,temperature:0.1,frequency_penalty:0.5,repetition_penalty:1.1});
              translated=String(result.response||result.choices&&result.choices[0]&&result.choices[0].message&&result.choices[0].message.content||result.result&&result.result.response||"").trim().replace(/^\x60\x60\x60(?:text)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"").replace(/^(?:translation|번역|แปล|bản dịch)\s*:\s*/i,"");
            }else if(provider==="google-cloud"){
              const response=await fetch("https://translation.googleapis.com/language/translate/v2?key="+encodeURIComponent(env.GOOGLE_TRANSLATE_API_KEY),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({q:chunk,source:source,target:target,format:"text"})});
              if(!response.ok)throw Error("Google Cloud Translation HTTP "+response.status);
              const result=await response.json().catch(()=>null);translated=String(result&&result.data&&result.data.translations&&result.data.translations[0]&&result.data.translations[0].translatedText||"").trim();
            }else if(provider==="google"){
              const endpoint=new URL("https://translate.googleapis.com/translate_a/single");endpoint.searchParams.set("client","gtx");endpoint.searchParams.set("sl",source);endpoint.searchParams.set("tl",target);endpoint.searchParams.set("dt","t");endpoint.searchParams.set("q",chunk);
              const response=await fetch(endpoint,{headers:{"user-agent":"Mozilla/5.0","accept":"application/json"}});if(!response.ok)throw Error("Google Translate HTTP "+response.status);const result=await response.json().catch(()=>null);translated=Array.isArray(result?.[0])?result[0].map(segment=>segment?.[0]||"").join("").trim():"";
            }else if(provider==="deepl"){
              const response=await fetch(String(env.DEEPL_API_URL||"https://api-free.deepl.com").replace(/\/$/,"")+"/v2/translate",{method:"POST",headers:{"authorization":"DeepL-Auth-Key "+env.DEEPL_AUTH_KEY,"content-type":"application/json"},body:JSON.stringify({text:[chunk],source_lang:deeplCodes[source],target_lang:deeplCodes[target]})});if(!response.ok)throw Error("DeepL HTTP "+response.status);const result=await response.json().catch(()=>null);translated=String(result?.translations?.[0]?.text||"").trim();
            }else if(provider==="mymemory"){
              const endpoint=new URL("https://api.mymemory.translated.net/get");endpoint.searchParams.set("q",chunk);endpoint.searchParams.set("langpair",source+"|"+target);
              const response=await fetch(endpoint,{headers:{"user-agent":"Mozilla/5.0","accept":"application/json"}});if(!response.ok)throw Error("MyMemory HTTP "+response.status);const result=await response.json().catch(()=>null);translated=String(result?.responseData?.translatedText||"").trim();if(Number(result?.responseStatus||0)!==200||/^MYMEMORY WARNING/i.test(translated))throw Error(String(result?.responseDetails||"MyMemory returned empty result"));
            }else if(provider==="libretranslate"){
              const response=await fetch("https://translate.argosopentech.com/translate",{method:"POST",headers:{"content-type":"application/json","accept":"application/json"},body:JSON.stringify({q:chunk,source,target,format:"text"})});if(!response.ok)throw Error("LibreTranslate HTTP "+response.status);const result=await response.json().catch(()=>null);translated=String(result?.translatedText||"").trim();
            }
            if(!translated)throw Error(provider+" returned an empty result");
            if(!isGood(translated,chunk))throw Error(provider+" translation quality check failed (repetition or wrong target script)");
            translatedParts.push(translated);
          }
          return json({translated:translatedParts.join(" ").trim(),target,source,provider});
        }catch(error){providerErrors[provider]=String(error?.message||error);console.warn("Translation provider failed",{provider,target,error:providerErrors[provider]});}
      }
      return json({error:"translation_unavailable",message:"선택한 번역 서비스와 대체 서비스가 번역을 완료하지 못했습니다.",provider_errors:providerErrors},502);
    }

    if (path === "/api/admin/yupoo/import" && request.method === "POST") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));
      const ids=Array.isArray(body.ids)?[...new Set(body.ids.map(value=>String(value)).filter(value=>/^\d{4,20}$/.test(value)))].slice(0,40):[];
      if (!ids.length) return json({error:"no_items_selected"},400);
      const existing=await env.DB.prepare("SELECT slug FROM products WHERE slug IN ("+ids.map(()=>"?").join(",")+")").bind(...ids.map(id=>"yf-"+id)).all();
      const known=new Set((existing.results||[]).map(row=>row.slug));
      const imported=[];
      for (const id of ids) {
        if (known.has("yf-"+id)) continue;
        const response=await fetch(`https://koreafactory.x.yupoo.com/albums/${id}`,{headers:{"user-agent":"Mozilla/5.0","accept":"text/html"}});
        if (!response.ok) continue;
        const html=await response.text();
        const titleRaw=html.match(/<meta[^>]+(?:property=["']og:title["'][^>]+content|content=["']([^"']+)["'][^>]+property=["']og:title["'])/i);
        const title=String(titleRaw?.[1]||html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||`Yupoo ${id}`).replace(/<[^>]*>/g,"").replace(/\s*[-|·].*$/," ").replace(/&amp;/g,"&").trim().slice(0,240);
        const candidates=[...html.matchAll(/https?:[^"' <>]+/g)].map(match=>match[0].replaceAll("&amp;","&")).filter(value=>value.startsWith("https://photo.yupoo.com/koreafactory/")&&/\.(?:jpg|jpeg|png|webp)(?:[?#].*)?$/i.test(value));
        const images=[...new Set(candidates.filter(value=>!value.includes("/square.")))].slice(0,30);
        const productId="yf-"+id;
        await env.DB.prepare("INSERT OR IGNORE INTO products (id,category_id,name_i18n_json,slug,summary_i18n_json,description_html,is_active) VALUES (?,NULL,?,?,?,'',0)").bind(productId,JSON.stringify({ko:title}),"yf-"+id,JSON.stringify({ko:"Yupoo supplier item — review price, category and translations before publishing."})).run();
        await env.DB.prepare("UPDATE products SET description_html=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(`<p><a href="https://koreafactory.x.yupoo.com/albums/${id}" target="_blank" rel="noopener noreferrer">Supplier album</a></p>`,productId).run();
        for (const [index,image] of images.entries()) await env.DB.prepare("INSERT OR IGNORE INTO product_images (id,product_id,image_url,alt_i18n_json,sort_order,is_primary) VALUES (?,?,?,?,?,?)").bind(`yf-img-${id}-${index}`,productId,image,JSON.stringify({ko:title}),index,index===0?1:0).run();
        imported.push({id:productId,title,image_count:images.length});
      }
      return json({ok:true,imported});
    }

    if (path === "/api/admin/yupoo/images" && request.method === "POST") {
      const admin=await getAdmin(request,env);
      if(!admin)return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));
      const id=String(body.product_id||"").trim();
      if(!id)return json({error:"product_id_required",message:"상품을 먼저 저장해 주세요."},400);
      const product=await env.DB.prepare("SELECT slug,name_i18n_json,description_html,description_i18n_json FROM products WHERE id=? LIMIT 1").bind(id).first();
      if(!product)return json({error:"product_not_found",message:"저장된 상품을 찾지 못했습니다."},404);
      const descriptions=parseI18nObject(product.description_i18n_json);
      const source=String(descriptions.ko||product.description_html||"");
      const slug=String(product.slug||"");
      const idMatch=slug.match(/^yf-(\d{4,20})$/)||source.match(/koreafactory\.x\.yupoo\.com\/(?:albums\/)?(\d{4,20})/);
      const albumId=idMatch?.[1];
      if(!albumId)return json({error:"yupoo_album_not_found",message:"상품 주소에서 Yupoo 앨범 번호를 찾지 못했습니다. 상품 설명에 원본 Yupoo 앨범 주소가 있는지 확인해 주세요."},400);
      // Yupoo numeric album links are served in both /{id} and /albums/{id} forms;
      // some albums require the uid query parameter to resolve correctly.
      const pageUrls=[`https://koreafactory.x.yupoo.com/${albumId}?uid=1`,`https://koreafactory.x.yupoo.com/${albumId}`,`https://koreafactory.x.yupoo.com/albums/${albumId}?uid=1`,`https://koreafactory.x.yupoo.com/albums/${albumId}`];
      let html="",lastStatus=0,finalUrl="",lastFetchError="",attempts=[];
      for(const pageUrl of pageUrls){
        try{
          const attempt=await fetch(pageUrl,{headers:{"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36","accept":"text/html,application/xhtml+xml","referer":"https://koreafactory.x.yupoo.com/"}});
          lastStatus=attempt.status;
          attempts.push({url:pageUrl,status:attempt.status,ok:attempt.ok,content_type:attempt.headers.get("content-type")||""});
          if(attempt.ok){html=await attempt.text();finalUrl=attempt.url||pageUrl;break;}
        }catch(error){lastFetchError=String(error?.message||error);attempts.push({url:pageUrl,error:lastFetchError});}
      }
      if(!html)return json({error:"yupoo_unavailable",message:`Yupoo 앨범 페이지에 접속하지 못했습니다. 마지막 HTTP 상태: ${lastStatus||"응답 없음"}`,diagnostics:{stage:"album_fetch",album_id:albumId,attempts,last_error:lastFetchError}},502);
      const normalized=html.replaceAll("\\\\/","/").replaceAll("&amp;","&").replaceAll("\\u002F","/").replaceAll("\\u003A",":");
      const candidates=[];
      const imagePattern=/(?:https?:)?\\?\/\\?\/photo\\.yupoo\\.com\\?\/koreafactory\\?\/[A-Za-z0-9_-]+\\?\/[A-Za-z0-9_.-]+\\.(?:jpg|jpeg|png|webp)(?:\\?[^"'<>\\s]*)?/gi;
      for(const match of normalized.matchAll(imagePattern)){
        const value=match[0].replaceAll("\\/","/").replaceAll("\\u002F","/");
        candidates.push(value.startsWith("//")?"https:"+value:value.startsWith("http")?value:"https:"+value);
      }
      const unique=[...new Set(candidates)];
      // Prefer original hash-named files over Yupoo's small preview derivatives.
      const originals=unique.filter(value=>!/\/(?:medium|square|small|thumb|thumbnail)\.(?:jpg|jpeg|png|webp)(?:[?#].*)?$/i.test(value));
      const albumImages=(originals.length?originals:unique).slice(0,40);
      if(!albumImages.length){
        const lower=normalized.toLowerCase();
        const signals={html_length:html.length,photo_domain_present:lower.includes("photo.yupoo.com"),image_extension_present:/\\.(?:jpg|jpeg|png|webp)/i.test(normalized),lazyload_marker_present:/data-src|data-original|imageurl|image_url|album.?photos/i.test(normalized),captcha_or_block_marker:/captcha|verify you are human|access denied|cloudflare/i.test(normalized),page_title:(html.match(/<title[^>]*>([\\s\\S]*?)<\/title>/i)?.[1]||"").replace(/<[^>]*>/g," ").trim().slice(0,180)};
        return json({error:"yupoo_images_not_found",message:"앨범 페이지는 열렸지만 인식 가능한 이미지 주소를 찾지 못했습니다.",diagnostics:{stage:"image_extract",album_id:albumId,final_url:finalUrl,http_status:lastStatus,attempts,html_length:html.length,signals,matched_image_urls:unique.length,matched_preview_urls:unique.slice(0,5)}},404);
      }
      const current=await env.DB.prepare("SELECT image_url FROM product_images WHERE product_id=? ORDER BY sort_order").bind(id).all();
      const existing=new Set((current.results||[]).map(row=>String(row.image_url||"").replace(/[?#].*$/,"")));
      const additions=albumImages.filter(image=>!existing.has(image.replace(/[?#].*$/,""))).slice(0,Math.max(0,40-existing.size));
      return json({ok:true,found:albumImages.length,added:additions.length,images:additions});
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


    if (path.startsWith("/api/customer/")) {
      const customer = await getCustomer(request,env);
      if (!customer) return json({error:"unauthorized"},401);
      if (path === "/api/customer/profile" && request.method === "GET") {
        const user = await env.DB.prepare("SELECT id,email,name,phone,postal_code,address1,address2,preferred_locale,preferred_currency,created_at FROM users WHERE id=? AND role='customer' LIMIT 1").bind(customer.id).first();
        return user ? json({ok:true,user}) : json({error:"unauthorized"},401);
      }
      if (path === "/api/customer/profile" && request.method === "PATCH") {
        const body=await request.json().catch(()=>null);if(!body||typeof body!=="object")return json({error:"invalid_json"},400);
        const name=String(body.name||"").trim().slice(0,120),phone=String(body.phone||"").trim().slice(0,80),postal=String(body.postal_code||"").trim().slice(0,40),address1=String(body.address1||"").trim().slice(0,500),address2=String(body.address2||"").trim().slice(0,500);
        const locale=SUPPORTED_LOCALES.includes(body.preferred_locale)?body.preferred_locale:"ko",currency=["CNY","KRW","USD","THB","VND"].includes(body.preferred_currency)?body.preferred_currency:"KRW";
        if(!name)return json({error:"name_required"},400);
        await env.DB.prepare("UPDATE users SET name=?,phone=?,postal_code=?,address1=?,address2=?,preferred_locale=?,preferred_currency=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='customer'").bind(name,phone,postal,address1,address2,locale,currency,customer.id).run();return json({ok:true});
      }
      if (path === "/api/customer/password" && request.method === "POST") {
        const body=await request.json().catch(()=>null),current=String(body?.current_password||""),next=String(body?.new_password||"");
        if(next.length<6||next.length>128)return json({error:"password_length"},400);
        const row=await env.DB.prepare("SELECT password_hash FROM users WHERE id=? AND role='customer' LIMIT 1").bind(customer.id).first();
        if(!row||!(await verifyPassword(current,row.password_hash)))return json({error:"current_password_invalid"},400);
        const hash=await hashPassword(next);await env.DB.prepare("UPDATE users SET password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='customer'").bind(hash,customer.id).run();return json({ok:true});
      }
      if (path === "/api/customer/orders" && request.method === "GET") {
        const result=await env.DB.prepare("SELECT o.id,o.order_number,o.status,o.payment_status,o.total_cny,o.total_display_amount,o.display_currency,o.created_at,sh.carrier_name,sh.tracking_number,sh.tracking_url,sh.status AS shipping_status FROM orders o LEFT JOIN shipping sh ON sh.order_id=o.id WHERE o.user_id=? OR lower(o.guest_email)=lower(?) ORDER BY o.created_at DESC LIMIT 50").bind(customer.id,customer.email).all();
        const orders=result.results||[];if(!orders.length)return json({items:[]});
        const ids=orders.map(o=>o.id),placeholders=ids.map(()=>"?").join(",");
        const itemRows=await env.DB.prepare("SELECT order_id,product_name_snapshot,option_snapshot_json,unit_price_cny,quantity,line_total_cny,image_url_snapshot FROM order_items WHERE order_id IN ("+placeholders+") ORDER BY rowid").bind(...ids).all();
        const grouped=new Map();for(const item of itemRows.results||[]){if(!grouped.has(item.order_id))grouped.set(item.order_id,[]);grouped.get(item.order_id).push(item);}
        return json({items:orders.map(order=>({...order,items:grouped.get(order.id)||[]}))});
      }
      if (path === "/api/customer/likes" && request.method === "GET") {
        const result=await env.DB.prepare("SELECT l.id AS like_id,p.id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.sale_price_cny,p.discount_price_cny,p.show_sale_price,p.show_discount_price,(SELECT image_url FROM product_images i WHERE i.product_id=p.id ORDER BY i.is_primary DESC,i.sort_order LIMIT 1) AS image_url FROM likes l JOIN products p ON p.id=l.product_id WHERE l.user_id=? AND p.is_active=1 ORDER BY l.created_at DESC LIMIT 100").bind(customer.id).all();
        const locale=SUPPORTED_LOCALES.includes(url.searchParams.get("locale"))?url.searchParams.get("locale"):"ko";
        return json({items:(result.results||[]).map(row=>({...row,name:parseI18n(row.name_i18n_json,locale),summary:parseI18n(row.summary_i18n_json,locale),price_cny:row.show_discount_price&&row.discount_price_cny!==null?row.discount_price_cny:(row.show_sale_price?row.sale_price_cny:null)}))});
      }
      if (path === "/api/customer/likes" && request.method === "POST") {
        const body=await request.json().catch(()=>null),productId=String(body?.product_id||"");if(!productId)return json({error:"product_id_required"},400);
        const product=await env.DB.prepare("SELECT id FROM products WHERE id=? AND is_active=1 LIMIT 1").bind(productId).first();if(!product)return json({error:"product_not_found"},404);
        const existing=await env.DB.prepare("SELECT id FROM likes WHERE user_id=? AND product_id=? LIMIT 1").bind(customer.id,productId).first();
        if(!existing)await env.DB.prepare("INSERT INTO likes (id,product_id,user_id) VALUES (?,?,?)").bind(crypto.randomUUID(),productId,customer.id).run();return json({ok:true,liked:true});
      }
      if (path === "/api/customer/likes" && request.method === "DELETE") {
        const productId=String(url.searchParams.get("product_id")||"");if(!productId)return json({error:"product_id_required"},400);
        await env.DB.prepare("DELETE FROM likes WHERE user_id=? AND product_id=?").bind(customer.id,productId).run();return json({ok:true,liked:false});
      }
      return json({error:"not_found"},404);
    }

    if (path === "/api/admin/overview" && request.method === "GET") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
      const [productCounts,memberCount,orderCounts,productRows,memberRows,orderRows] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active FROM products").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE role='customer'").first(),
        env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN payment_status='unpaid' THEN 1 ELSE 0 END) AS pending FROM orders").first(),
        env.DB.prepare("SELECT p.id,p.slug,p.name_i18n_json,p.is_active,p.created_at,c.name_i18n_json AS category_name_i18n_json FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.created_at DESC,p.slug LIMIT 100").all(),
        env.DB.prepare("SELECT id,email,name,email_verified_at,created_at FROM users WHERE role='customer' ORDER BY created_at DESC LIMIT 100").all(),
        env.DB.prepare("SELECT o.id,o.order_number,o.status,o.payment_status,o.total_cny,o.created_at,o.guest_email,o.customer_snapshot_json,u.name AS customer_name FROM orders o LEFT JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 100").all()
      ]);
      return json({
        ok:true,
        counts:{products:Number(productCounts?.total||0),active_products:Number(productCounts?.active||0),members:Number(memberCount?.total||0),orders:Number(orderCounts?.total||0),pending_payments:Number(orderCounts?.pending||0)},
        products:(productRows.results||[]).map(row=>({id:row.id,slug:row.slug,name:parseI18n(row.name_i18n_json,locale),category:parseI18n(row.category_name_i18n_json,locale),is_active:!!row.is_active,created_at:row.created_at})),
        members:memberRows.results||[],
        orders:orderRows.results||[]
      });
    }

    if(path==="/api/admin/products/bulk"&&request.method==="DELETE"){
      const admin=await getAdmin(request,env);
      if(!admin)return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));
      const ids=Array.isArray(body.ids)?[...new Set(body.ids.map(id=>String(id||"")).filter(Boolean))].slice(0,100):[];
      if(!ids.length)return json({error:"ids_required"},400);
      const statements=ids.map(id=>env.DB.prepare("UPDATE products SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id));
      const results=await env.DB.batch(statements);
      const deleted=results.reduce((count,result)=>count+(result.meta?.changes||0),0);
      return json({ok:true,deleted});
    }

    if(path==="/api/admin/products/bulk"&&request.method==="PATCH"){
      const admin=await getAdmin(request,env);
      if(!admin)return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));
      const locale=SUPPORTED_LOCALES.includes(body.locale)?body.locale:"ko";
      const items=Array.isArray(body.items)?body.items.slice(0,100):[];
      if(!items.length)return json({error:"items_required"},400);
      const statements=[];
      for(const item of items){
        const id=String(item?.id||"");
        const previous=await env.DB.prepare("SELECT id,name_i18n_json,summary_i18n_json,description_html,description_i18n_json FROM products WHERE id=? LIMIT 1").bind(id).first();
        if(!previous)return json({error:"product_not_found",id},404);
        const slug=String(item.slug||"").trim().toLowerCase();
        if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return json({error:"invalid_slug",id},400);
        const categoryId=String(item.category_id||"").trim()||null;
        if(categoryId&&!await env.DB.prepare("SELECT id FROM categories WHERE id=? LIMIT 1").bind(categoryId).first())return json({error:"invalid_category",id},400);
        const nameI18n=parseI18nObject(previous.name_i18n_json);
        const summaryI18n=parseI18nObject(previous.summary_i18n_json);
        const descriptionI18n=parseI18nObject(previous.description_i18n_json);
        nameI18n[locale]=String(item.name??nameI18n[locale]??"").trim().slice(0,10000);
        summaryI18n[locale]=String(item.summary??summaryI18n[locale]??"").trim().slice(0,10000);
        if(item.description!==undefined)descriptionI18n[locale]=plainTextToRichHtml(String(item.description).slice(0,30000));
        if(!nameI18n.ko)return json({error:"product_name_required",id},400);
        const prices=[item.supplier_price_cny,item.sale_price_cny,item.discount_price_cny].map(value=>value===""||value===null||value===undefined?null:Number(value));
        const derivedSupplierPrice=extractKoreanShippingPrice(summaryI18n.ko);if(derivedSupplierPrice!==null){prices[0]=derivedSupplierPrice;prices[1]=derivedSupplierPrice*2;}
        if(prices.some(value=>value!==null&&(!Number.isFinite(value)||value<0)))return json({error:"invalid_price",id},400);
        const descriptionHtml=locale==="ko"?(descriptionI18n.ko||previous.description_html||""):previous.description_html||"";
        statements.push(env.DB.prepare("UPDATE products SET slug=?,category_id=?,name_i18n_json=?,summary_i18n_json=?,description_html=?,description_i18n_json=?,supplier_price_cny=?,sale_price_cny=?,discount_price_cny=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(slug,categoryId,JSON.stringify(normalizeI18n(nameI18n)),JSON.stringify(normalizeI18n(summaryI18n)),descriptionHtml,JSON.stringify(normalizeDescriptionI18n(descriptionI18n,descriptionHtml)),...prices,id));
      }
      try{await env.DB.batch(statements);}catch(error){if(String(error).includes("UNIQUE constraint failed"))return json({error:"duplicate_slug"},409);if(String(error).includes("FOREIGN KEY constraint failed"))return json({error:"invalid_category"},400);throw error;}
      return json({ok:true,updated:statements.length});
    }

    if(path==="/api/admin/localization/product"&&request.method==="PATCH"){
      const admin=await getAdmin(request,env);if(!admin)return json({error:"unauthorized"},401);
      const body=await request.json().catch(()=>({}));const id=String(body.id||"").trim(),locale=String(body.locale||"");
      if(!id||!SUPPORTED_LOCALES.includes(locale)||locale==="ko")return json({error:"invalid_localization_request"},400);
      const product=await env.DB.prepare("SELECT id,name_i18n_json,summary_i18n_json,description_html,description_i18n_json FROM products WHERE id=? LIMIT 1").bind(id).first();
      if(!product)return json({error:"product_not_found"},404);
      const names=parseI18nObject(product.name_i18n_json),summaries=parseI18nObject(product.summary_i18n_json),descriptions=parseI18nObject(product.description_i18n_json),input=body.translations&&typeof body.translations==="object"?body.translations:{};
      const updated={name:false,summary:false,description:false,options:0,option_values:0},statements=[];
      if(!String(names[locale]||"").trim()&&String(input.name||"").trim()){names[locale]=String(input.name).trim().slice(0,10000);updated.name=true;}
      if(!String(summaries[locale]||"").trim()&&String(input.summary||"").trim()){summaries[locale]=String(input.summary).trim().slice(0,10000);updated.summary=true;}
      const sourceDescription=String(descriptions.ko||product.description_html||"");
      if((!String(descriptions[locale]||"").trim()||body.force_description===true)&&String(input.description_html||"").trim()&&sourceDescription){descriptions[locale]=sanitizeRichHtml(input.description_html);updated.description=true;}
      if(updated.name||updated.summary||updated.description)statements.push(env.DB.prepare("UPDATE products SET name_i18n_json=?,summary_i18n_json=?,description_i18n_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(JSON.stringify(normalizeI18n(names)),JSON.stringify(normalizeI18n(summaries)),JSON.stringify(normalizeDescriptionI18n(descriptions,product.description_html)),id));
      const optionRows=await env.DB.prepare("SELECT id,name_i18n_json FROM product_options WHERE product_id=?").bind(id).all();
      const valueRows=await env.DB.prepare("SELECT ov.id,ov.option_id,ov.value_i18n_json FROM option_values ov JOIN product_options po ON po.id=ov.option_id WHERE po.product_id=?").bind(id).all();
      const optionInputs=new Map((Array.isArray(body.options)?body.options:[]).map(item=>[String(item.id||""),item]));
      for(const option of optionRows.results||[]){const item=optionInputs.get(String(option.id));if(!item)continue;const optionNames=parseI18nObject(option.name_i18n_json);
        if(!String(optionNames[locale]||"").trim()&&String(item.name||"").trim()){optionNames[locale]=String(item.name).trim().slice(0,500);statements.push(env.DB.prepare("UPDATE product_options SET name_i18n_json=? WHERE id=? AND product_id=?").bind(JSON.stringify(normalizeI18n(optionNames)),option.id,id));updated.options++;}
        const valueInputs=new Map((Array.isArray(item.values)?item.values:[]).map(value=>[String(value.id||""),value]));
        for(const value of valueRows.results||[]){if(value.option_id!==option.id)continue;const v=valueInputs.get(String(value.id));if(!v)continue;const valueNames=parseI18nObject(value.value_i18n_json);if(!String(valueNames[locale]||"").trim()&&String(v.text||"").trim()){valueNames[locale]=String(v.text).trim().slice(0,500);statements.push(env.DB.prepare("UPDATE option_values SET value_i18n_json=? WHERE id=? AND option_id=?").bind(JSON.stringify(normalizeI18n(valueNames)),value.id,option.id));updated.option_values++;}}
      }
      if(statements.length){try{await env.DB.batch(statements);}catch(error){console.error("Product localization D1 batch failed",{product_id:id,locale,statement_count:statements.length,error:String(error?.message||error)});return json({error:"translation_save_failed",message:"번역은 생성됐지만 D1 저장에 실패했습니다.",detail:String(error?.message||error).slice(0,500),id,locale,statement_count:statements.length},500);}}return json({ok:true,id,locale,updated,protected_existing:true});
    }
    if (path === "/api/admin/products") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      if (request.method === "GET") {
        const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
        const id = url.searchParams.get("id");
        if (id) {
          const product = await env.DB.prepare("SELECT * FROM products WHERE id=? LIMIT 1").bind(id).first();
          if (!product) return json({error:"product_not_found"},404);
          const [images,options] = await Promise.all([
            env.DB.prepare("SELECT id,image_url,alt_i18n_json,sort_order,is_primary FROM product_images WHERE product_id=? ORDER BY is_primary DESC,sort_order").bind(id).all(),
            env.DB.prepare("SELECT id,name_i18n_json,sort_order,required FROM product_options WHERE product_id=? ORDER BY sort_order").bind(id).all()
          ]);
          const optionRows = options.results||[];
          const values = optionRows.length ? await env.DB.prepare("SELECT id,option_id,value_i18n_json,price_delta_cny,stock_quantity,sku,sort_order FROM option_values WHERE option_id IN (SELECT id FROM product_options WHERE product_id=?) ORDER BY sort_order").bind(id).all() : {results:[]};
          return json({product,images:images.results||[],options:optionRows.map(option=>({...option,values:(values.results||[]).filter(value=>value.option_id===option.id)}))});
        }
        const page=Math.max(1,Math.trunc(Number(url.searchParams.get("page"))||1));
        const limit=Math.min(50,Math.max(1,Math.trunc(Number(url.searchParams.get("limit"))||20)));
        const offset=(page-1)*limit;
        const search=String(url.searchParams.get("q")||"").trim().slice(0,100).toLowerCase();
        const categoryId=String(url.searchParams.get("category_id")||"").trim().slice(0,100);
        const searchClause="(LOWER(p.slug) LIKE ? OR LOWER(COALESCE(json_extract(p.name_i18n_json,'$.'||?),json_extract(p.name_i18n_json,'$.en'),json_extract(p.name_i18n_json,'$.ko'),'')) LIKE ? OR LOWER(COALESCE(json_extract(p.summary_i18n_json,'$.'||?),json_extract(p.summary_i18n_json,'$.en'),json_extract(p.summary_i18n_json,'$.ko'),'')) LIKE ? OR LOWER(COALESCE(json_extract(p.description_i18n_json,'$.'||?),p.description_html,'')) LIKE ?)";
        const conditions=[];if(search)conditions.push(searchClause);if(categoryId)conditions.push("p.category_id=?");
        const where=conditions.length?" WHERE "+conditions.join(" AND "):"";
        const pattern="%"+search+"%";
        const countQuery=env.DB.prepare("SELECT COUNT(*) AS total FROM products p"+where);
        const filterBindings=[];if(search)filterBindings.push(pattern,locale,pattern,locale,pattern,locale,pattern);if(categoryId)filterBindings.push(categoryId);const countResult=filterBindings.length?await countQuery.bind(...filterBindings).first():await countQuery.first();
        const total=Number(countResult?.total||0);
        const listQuery="SELECT p.id,p.slug,p.name_i18n_json,p.summary_i18n_json,p.description_html,p.description_i18n_json,p.category_id,p.supplier_price_cny,p.sale_price_cny,p.discount_price_cny,p.is_active,p.is_featured,p.created_at,c.name_i18n_json AS category_name_i18n_json,(SELECT pi.image_url FROM product_images pi WHERE pi.product_id=p.id ORDER BY pi.is_primary DESC,pi.sort_order ASC LIMIT 1) AS image_url,(SELECT COUNT(*) FROM product_images pic WHERE pic.product_id=p.id) AS image_count,(SELECT json_group_array(json_object('name_i18n_json',o.name_i18n_json,'values',json(COALESCE((SELECT json_group_array(json_object('value_i18n_json',ov.value_i18n_json)) FROM option_values ov WHERE ov.option_id=o.id),'[]')))) FROM product_options o WHERE o.product_id=p.id) AS options_json FROM products p LEFT JOIN categories c ON c.id=p.category_id"+where+" ORDER BY p.created_at DESC,p.slug LIMIT ? OFFSET ?";
        const listBindings=[...filterBindings,limit,offset];const result=await env.DB.prepare(listQuery).bind(...listBindings).all();
        return withD1ReadMetric(json({items:(result.results||[]).map(row=>({...row,name:parseI18n(row.name_i18n_json,locale),summary:parseI18n(row.summary_i18n_json,locale),summary_ko:parseI18n(row.summary_i18n_json,"ko"),description:parseI18n(row.description_i18n_json,locale)||row.description_html||"",category:parseI18n(row.category_name_i18n_json,locale),options:safeJsonArray(row.options_json).map(option=>({name:parseI18n(option.name_i18n_json,locale),values:(Array.isArray(option.values)?option.values:safeJsonArray(option.values)).map(value=>parseI18n(value.value_i18n_json,locale))}))})),total,page,limit}),result);
    }
      if (request.method === "DELETE") {
        const id = url.searchParams.get("id");
        if (!id) return json({error:"product_id_required"},400);
        const result = await env.DB.prepare("UPDATE products SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id).run();
        return result.meta?.changes ? json({ok:true,removed:true}) : json({error:"product_not_found"},404);
      }
      if (request.method !== "POST" && request.method !== "PUT") return json({error:"method_not_allowed"},405);
      const body = await request.json().catch(()=>null);
      if (!body || typeof body !== "object") return json({error:"invalid_json"},400);
      const id = request.method === "PUT" ? String(body.id||"") : crypto.randomUUID();
      const slug = String(body.slug||"").trim().toLowerCase();
      const nameI18n = normalizeI18n(body.name_i18n);
      const summaryI18n = normalizeI18n(body.summary_i18n);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return json({error:"invalid_slug",message:"Use lowercase letters, numbers, and hyphens for the product slug."},400);
      if (!nameI18n.ko) return json({error:"product_name_required",message:"A Korean product name is required."},400);
      const categoryId = String(body.category_id||"").trim()||null;
      const numberOrNull = value => value===""||value===null||value===undefined ? null : Number(value);
      const supplierPrice = numberOrNull(body.supplier_price_cny), salePrice = numberOrNull(body.sale_price_cny), discountPrice = numberOrNull(body.discount_price_cny);
      if ([supplierPrice,salePrice,discountPrice].some(value=>value!==null&&(!Number.isFinite(value)||value<0))) return json({error:"invalid_price"},400);
      const images = Array.isArray(body.images) ? body.images.slice(0,30).map(String).map(value=>value.trim()).filter(Boolean) : [];
      if (images.some(value=>value.length>2048||(!value.startsWith("https://")&&!value.startsWith("/")))) return json({error:"invalid_image_url"},400);
      const options = Array.isArray(body.options) ? body.options.slice(0,20) : [];
      if (body.options!==undefined&&!Array.isArray(body.options)) return json({error:"invalid_options"},400);
      if (request.method === "PUT" && !await env.DB.prepare("SELECT id FROM products WHERE id=? LIMIT 1").bind(id).first()) return json({error:"product_not_found"},404);
      const previousImages = request.method === "PUT" ? await env.DB.prepare("SELECT image_url,alt_i18n_json FROM product_images WHERE product_id=?").bind(id).all() : {results:[]};
      const previousAlt = new Map((previousImages.results||[]).map(image=>[image.image_url,image.alt_i18n_json||"{}"]));
      const statements = [];
      if (request.method === "POST") {
        statements.push(env.DB.prepare("INSERT INTO products (id,category_id,name_i18n_json,slug,summary_i18n_json,description_html,description_i18n_json,supplier_price_cny,sale_price_cny,discount_price_cny,show_supplier_price,show_sale_price,show_discount_price,stock_mode,is_featured,is_active) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,categoryId,JSON.stringify(nameI18n),slug,JSON.stringify(summaryI18n),sanitizeRichHtml(body.description_html),JSON.stringify(normalizeDescriptionI18n(body.description_i18n,body.description_html)),supplierPrice,salePrice,discountPrice,body.show_supplier_price?1:0,body.show_sale_price===false?0:1,body.show_discount_price===false?0:1,body.stock_mode==="untracked"?"untracked":"tracked",body.is_featured?1:0,body.is_active===false?0:1));
      } else {
        if (!id) return json({error:"product_id_required"},400);
        statements.push(env.DB.prepare("UPDATE products SET category_id=?,name_i18n_json=?,slug=?,summary_i18n_json=?,description_html=?,description_i18n_json=?,supplier_price_cny=?,sale_price_cny=?,discount_price_cny=?,show_supplier_price=?,show_sale_price=?,show_discount_price=?,stock_mode=?,is_featured=?,is_active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(categoryId,JSON.stringify(nameI18n),slug,JSON.stringify(summaryI18n),sanitizeRichHtml(body.description_html),JSON.stringify(normalizeDescriptionI18n(body.description_i18n,body.description_html)),supplierPrice,salePrice,discountPrice,body.show_supplier_price?1:0,body.show_sale_price===false?0:1,body.show_discount_price===false?0:1,body.stock_mode==="untracked"?"untracked":"tracked",body.is_featured?1:0,body.is_active===false?0:1,id));
        statements.push(env.DB.prepare("DELETE FROM product_images WHERE product_id=?").bind(id));
        statements.push(env.DB.prepare("DELETE FROM product_options WHERE product_id=?").bind(id));
      }
      images.forEach((image,index)=>statements.push(env.DB.prepare("INSERT INTO product_images (id,product_id,image_url,alt_i18n_json,sort_order,is_primary) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),id,image,previousAlt.get(image)||"{}",index,index===0?1:0)));
      for (const [optionIndex,option] of options.entries()) {
        const optionId = crypto.randomUUID();
        const optionName = normalizeI18n(option?.name_i18n||option?.name);
        if (!SUPPORTED_LOCALES.some(locale=>optionName[locale])) continue;
        statements.push(env.DB.prepare("INSERT INTO product_options (id,product_id,name_i18n_json,sort_order,required) VALUES (?,?,?,?,?)").bind(optionId,id,JSON.stringify(optionName),optionIndex,option?.required===false?0:1));
        for (const [valueIndex,value] of (Array.isArray(option?.values)?option.values.slice(0,100):[]).entries()) {
          const valueI18n = normalizeI18n(value?.value_i18n||value?.value);
          if (!SUPPORTED_LOCALES.some(locale=>valueI18n[locale])) continue;
          const delta = Number(value?.price_delta_cny||0);
          if (!Number.isFinite(delta)) return json({error:"invalid_option_price"},400);
          const rawStock = value?.stock_quantity;
          const stock = rawStock===""||rawStock===undefined||rawStock===null ? null : Number(rawStock);
          if (stock!==null&&(!Number.isFinite(stock)||stock<0)) return json({error:"invalid_option_stock"},400);
          statements.push(env.DB.prepare("INSERT INTO option_values (id,option_id,value_i18n_json,price_delta_cny,stock_quantity,sku,sort_order) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),optionId,JSON.stringify(valueI18n),delta,stock===null?null:Math.trunc(stock),value?.sku?String(value.sku).slice(0,100):null,valueIndex));
        }
      }
      try {
        const results = await env.DB.batch(statements);
        if (request.method === "PUT" && !results[0]?.meta?.changes) return json({error:"product_not_found"},404);
      } catch (error) {
        if (String(error).includes("UNIQUE constraint failed")) return json({error:"duplicate_slug"},409);
        if (String(error).includes("FOREIGN KEY constraint failed")) return json({error:"invalid_category"},400);
        throw error;
      }
      return json({ok:true,id},request.method==="POST"?201:200);
    }

    if (path === "/api/admin/categories") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      if (request.method === "GET") {
        const locale = SUPPORTED_LOCALES.includes(url.searchParams.get("locale")) ? url.searchParams.get("locale") : "ko";
        const result = await env.DB.prepare("SELECT c.id,c.parent_id,c.name_i18n_json,c.slug,c.sort_order,c.is_active,COUNT(p.id) AS product_count FROM categories c LEFT JOIN products p ON p.category_id=c.id GROUP BY c.id ORDER BY c.sort_order,c.slug").all();
        return json({items:(result.results||[]).map(row=>({...row,name:parseI18n(row.name_i18n_json,locale)}))});
      }
      if (request.method === "DELETE") {
        const id = url.searchParams.get("id");
        if (!id) return json({error:"category_id_required"},400);
        const used = await env.DB.prepare("SELECT COUNT(*) AS total FROM products WHERE category_id=? AND is_active=1").bind(id).first();
        if (Number(used?.total||0)>0) return json({error:"category_in_use",message:"Move or hide the active products in this category first."},409);
        const result = await env.DB.prepare("UPDATE categories SET is_active=0 WHERE id=?").bind(id).run();
        return result.meta?.changes ? json({ok:true}) : json({error:"category_not_found"},404);
      }
      if (request.method !== "POST" && request.method !== "PUT") return json({error:"method_not_allowed"},405);
      const body = await request.json().catch(()=>null);
      const id = request.method === "PUT" ? String(body?.id||"") : crypto.randomUUID();
      const slug = String(body?.slug||"").trim().toLowerCase();
      const nameI18n = normalizeI18n(body?.name_i18n);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||!nameI18n.ko) return json({error:"invalid_category",message:"Enter a Korean name and a lowercase slug using hyphens."},400);
      try {
        const result = request.method === "POST"
          ? await env.DB.prepare("INSERT INTO categories (id,parent_id,name_i18n_json,slug,sort_order,is_active) VALUES (?,NULL,?,?,?,?)").bind(id,JSON.stringify(nameI18n),slug,Math.trunc(Number(body.sort_order)||0),body.is_active===false?0:1).run()
          : await env.DB.prepare("UPDATE categories SET name_i18n_json=?,slug=?,sort_order=?,is_active=? WHERE id=?").bind(JSON.stringify(nameI18n),slug,Math.trunc(Number(body.sort_order)||0),body.is_active===false?0:1,id).run();
        if (request.method === "PUT" && !result.meta?.changes) return json({error:"category_not_found"},404);
      } catch (error) {
        if (String(error).includes("UNIQUE constraint failed")) return json({error:"duplicate_slug"},409);
        throw error;
      }
      return json({ok:true,id},request.method==="POST"?201:200);
    }


    if(path==="/api/admin/currency-settings"){const admin=await getAdmin(request,env);if(!admin)return json({error:"unauthorized"},401);const defaults={markup_percent:100};if(request.method==="GET"){const row=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='storefront_currency_settings' LIMIT 1").first();const saved=parseJsonObject(row?.value)||defaults;return json({markup_percent:Math.max(50,Math.min(200,Number(saved.markup_percent)||100)),base_currency:"CNY",base_rates:{CNY:1,KRW:200,USD:0.14,THB:5,VND:3600}});}if(request.method!=="PUT")return json({error:"method_not_allowed"},405);const body=await request.json().catch(()=>({}));const percent=Number(body.markup_percent);if(!Number.isFinite(percent)||percent<50||percent>200)return json({error:"invalid_markup_percent",message:"표시 환율 비율은 50~200% 사이여야 합니다."},400);await env.DB.prepare("INSERT INTO shop_settings(key,value,updated_at) VALUES('storefront_currency_settings',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify({markup_percent:Math.round(percent*10)/10})).run();return json({ok:true,markup_percent:Math.round(percent*10)/10});}
    if(path==="/api/admin/storefront-config"){
      const admin=await getAdmin(request,env);if(!admin)return json({error:"unauthorized"},401);
      if(request.method==="GET"){const row=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='storefront_branding' LIMIT 1").first();return json({settings:parseJsonObject(row?.value)||{}});}
      if(request.method!=="PUT")return json({error:"method_not_allowed"},405);const body=await request.json().catch(()=>({}));const title=String(body.title||"").trim().slice(0,80);const favicon=String(body.favicon_data_url||"").trim();
      if(!title)return json({error:"title_required"},400);if(favicon&&(!favicon.startsWith("data:image/")||favicon.length>700000))return json({error:"invalid_favicon"},400);
      await env.DB.prepare("INSERT INTO shop_settings(key,value,updated_at) VALUES('storefront_branding',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify({title,favicon_data_url:favicon})).run();return json({ok:true});
    }
    if(path==="/api/admin/shipping-page"){
      const admin=await getAdmin(request,env);if(!admin)return json({error:"unauthorized"},401);if(request.method==="GET"){const row=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='shipping_page' LIMIT 1").first();return json({content:parseJsonObject(row?.value)||{}});}if(request.method!=="PUT")return json({error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>({}));const html=sanitizeRichHtml(String(body.html||"").slice(0,30000));const title=String(body.title||"배송정보").trim().slice(0,100);await env.DB.prepare("INSERT INTO shop_settings(key,value,updated_at) VALUES('shipping_page',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify({title,html})).run();return json({ok:true});
    }
    if(path==="/api/admin/referral-settings"){
      const admin=await getAdmin(request,env);if(!admin)return json({error:"unauthorized"},401);if(admin.admin_level!=="super_admin")return json({error:"forbidden"},403);if(request.method==="GET"){const row=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='referral_settings' LIMIT 1").first();return json({settings:parseJsonObject(row?.value)||{commission_rate:5,discount_rate:3}});}if(request.method!=="PUT")return json({error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>({}));const commission=Number(body.commission_rate),discount=Number(body.discount_rate);if(!Number.isFinite(commission)||!Number.isFinite(discount)||commission<0||commission>50||discount<0||discount>50)return json({error:"invalid_rates"},400);await env.DB.prepare("INSERT INTO shop_settings(key,value,updated_at) VALUES('referral_settings',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify({commission_rate:commission,discount_rate:discount})).run();return json({ok:true});
    }
    if(path==="/api/referral/me"){
      const customer=await getCustomer(request,env);if(!customer)return json({error:"unauthorized"},401);if(!customer.is_referral_agent)return json({error:"referral_agent_required"},403);
      if(request.method==="POST"){const body=await request.json().catch(()=>({}));let code=String(body.code||"").trim().toUpperCase().replace(/[^A-Z0-9-]/g,"").slice(0,24);if(!code)code="R"+crypto.randomUUID().replace(/-/g,"").slice(0,9).toUpperCase();if(!/^[A-Z0-9-]{4,24}$/.test(code))return json({error:"invalid_code"},400);try{await env.DB.prepare("INSERT INTO referral_codes(id,agent_user_id,code) VALUES(?,?,?)").bind(crypto.randomUUID(),customer.id,code).run();}catch(error){if(String(error).includes("UNIQUE"))return json({error:"code_unavailable"},409);throw error;}return json({ok:true,code},201);}
      if(request.method==="PATCH"){const body=await request.json().catch(()=>({}));const code=String(body.code||"").trim().toUpperCase();const result=await env.DB.prepare("UPDATE referral_codes SET is_active=? WHERE agent_user_id=? AND code=?").bind(body.is_active?1:0,customer.id,code).run();return result.meta?.changes?json({ok:true}):json({error:"code_not_found"},404);}if(request.method!=="GET")return json({error:"method_not_allowed"},405);const codes=await env.DB.prepare("SELECT code,is_active,created_at FROM referral_codes WHERE agent_user_id=? ORDER BY created_at DESC").bind(customer.id).all();const orders=await env.DB.prepare("SELECT o.order_number,o.created_at,o.status,o.payment_status,o.total_cny,o.referral_discount_cny,o.referral_commission_cny,o.customer_snapshot_json FROM orders o WHERE o.referral_agent_user_id=? ORDER BY o.created_at DESC LIMIT 100").bind(customer.id).all();return json({codes:codes.results||[],orders:(orders.results||[]).map(o=>({...o,customer:parseJsonObject(o.customer_snapshot_json)}))});
    }

    if (path === "/api/admin/home-layout") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      if (request.method === "GET") {
        const result = await env.DB.prepare("SELECT h.section_key,h.title_i18n_json,h.sort_order,h.is_active,s.settings_json,(SELECT value FROM shop_settings WHERE key='homepage_footer' LIMIT 1) AS footer_json FROM homepage_sections h LEFT JOIN homepage_section_settings s ON s.section_key=h.section_key ORDER BY h.sort_order,h.section_key").all();
        return json({items:(result.results||[]).map(row=>({...row,...parseJsonObject(row.settings_json)})),footer:parseJsonObject(result.results?.[0]?.footer_json)});
      }
      if (request.method !== "PUT") return json({error:"method_not_allowed"},405);
      const body = await request.json().catch(()=>({}));
      if (!Array.isArray(body?.sections)||body.sections.length!==4||body.sections.some(section=>!section||typeof section!=="object")) return json({error:"invalid_sections"},400);
      const allowed = new Set(["hero","featured","catalog","likes"]);
      const keys = body.sections.map(section=>String(section.section_key||""));
      if (new Set(keys).size!==4||keys.length!==4||keys.some(key=>!allowed.has(key))||["hero","featured","catalog","likes"].some(key=>!keys.includes(key))) return json({error:"invalid_sections",message:"홈페이지 구성은 hero, featured, catalog, likes 네 항목이 각각 한 번씩 있어야 합니다.",received:keys},400);
      const statements = body.sections.flatMap((section,index)=>[
        env.DB.prepare("UPDATE homepage_sections SET title_i18n_json=?,sort_order=?,is_active=?,updated_at=CURRENT_TIMESTAMP WHERE section_key=?").bind(JSON.stringify(normalizeI18n(section.title_i18n_json)),index+1,section.is_active?1:0,section.section_key),
        env.DB.prepare("INSERT INTO homepage_section_settings (section_key,settings_json,updated_at) VALUES (?,?,CURRENT_TIMESTAMP) ON CONFLICT(section_key) DO UPDATE SET settings_json=excluded.settings_json,updated_at=CURRENT_TIMESTAMP").bind(section.section_key,JSON.stringify({image_url:section.section_key==="hero"&&/^https:\/\//i.test(String(section.image_url||""))?String(section.image_url).slice(0,1000):undefined,product_ids:Array.isArray(section.product_ids)?[...new Set(section.product_ids.map(String))].slice(0,100):[]}))
      ]);
      const footer=body.footer&&typeof body.footer==="object"?body.footer:{};
      const footerCopy=normalizeI18n(footer.copy_i18n_json||{});
      const footerLinks=normalizeI18n(footer.links_i18n_json||{});
      statements.push(env.DB.prepare("INSERT INTO shop_settings (key,value,updated_at) VALUES ('homepage_footer',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify({copy_i18n_json:footerCopy,links_i18n_json:footerLinks})));
      await env.DB.batch(statements);
      if(typeof caches!=="undefined"&&caches.default){for(const code of SUPPORTED_LOCALES){await caches.default.delete(new Request(new URL("/api/home-layout?locale="+code,url.origin).toString()));}}
      return json({ok:true});
    }

    if (path === "/api/admin/members") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      if (request.method === "GET") {
        try{const result = await env.DB.prepare("SELECT u.id,u.email,u.name,u.phone,u.postal_code,u.address1,u.address2,u.email_verified_at,u.created_at,u.member_tier,u.admin_level,u.is_referral_agent,u.role,(SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AS order_count,(SELECT COALESCE(SUM(o.total_cny),0) FROM orders o WHERE (o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AND o.payment_status='paid') AS paid_total_cny,(SELECT MAX(o.created_at) FROM orders o WHERE o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AS last_order_at FROM users u ORDER BY u.created_at DESC").all();return json({items:result.results||[]});}
        catch(error){if(!String(error?.message||error).includes("admin_level"))throw error;const result=await env.DB.prepare("SELECT u.id,u.email,u.name,u.phone,u.postal_code,u.address1,u.address2,u.email_verified_at,u.created_at,u.member_tier,CASE WHEN u.role='admin' THEN 'super_admin' ELSE 'normal' END AS admin_level,u.role,(SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AS order_count,(SELECT COALESCE(SUM(o.total_cny),0) FROM orders o WHERE (o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AND o.payment_status='paid') AS paid_total_cny,(SELECT MAX(o.created_at) FROM orders o WHERE o.user_id=u.id OR lower(o.guest_email)=lower(u.email)) AS last_order_at FROM users u ORDER BY u.created_at DESC").all();return json({items:result.results||[]});}
      }
      if (request.method !== "PATCH") return json({error:"method_not_allowed"},405);
      const body = await request.json().catch(()=>({}));
      const id = String(body?.id||"");
      if(body?.is_referral_agent!==undefined){if(admin.admin_level!=="super_admin")return json({error:"permission_change_forbidden"},403);if(!id)return json({error:"member_not_found"},400);const result=await env.DB.prepare("UPDATE users SET is_referral_agent=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='customer'").bind(body.is_referral_agent?1:0,id).run();return result.meta?.changes?json({ok:true}):json({error:"member_not_found"},404);}
      if(body?.admin_level!==undefined){
        const level=String(body.admin_level);if(!id||!["super_admin","admin","normal"].includes(level))return json({error:"invalid_admin_level"},400);
        if(admin.admin_level!=="super_admin")return json({error:"permission_change_forbidden"},403);
        const target=await env.DB.prepare("SELECT id,admin_level FROM users WHERE id=?").bind(id).first();if(!target)return json({error:"member_not_found"},404);
        if(id===admin.id&&target.admin_level!==level)return json({error:"cannot_change_own_level"},409);
        if(target.admin_level==="super_admin"&&level!=="super_admin"){const count=await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE admin_level='super_admin'").first();if(Number(count?.count||0)<=1)return json({error:"last_super_admin"},409);}
        await env.DB.prepare("UPDATE users SET admin_level=?,role=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(level,level==="normal"?"customer":"admin",id).run();return json({ok:true});
      }
      const tier = String(body?.member_tier||"");
      if (!id||!MEMBER_TIERS.includes(tier)) return json({error:"invalid_member_tier"},400);
      const result = await env.DB.prepare("UPDATE users SET member_tier=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='customer'").bind(tier,id).run();
      return result.meta?.changes ? json({ok:true}) : json({error:"member_not_found"},404);
    }

    if(path==="/api/admin/staff"){
      if(request.method==="GET"){
        try{const result=await env.DB.prepare("SELECT id,email,name,admin_level,admin_permissions_json,created_at FROM users WHERE role='admin' ORDER BY created_at").all();return json({items:(result.results||[]).map(row=>({...row,permissions:safeJsonArray(row.admin_permissions_json)}))});}
        catch(error){if(!String(error?.message||error).includes("admin_level")&&!String(error?.message||error).includes("admin_permissions_json"))throw error;const result=await env.DB.prepare("SELECT id,email,name,'super_admin' AS admin_level,'[\"all\"]' AS admin_permissions_json,created_at FROM users WHERE role='admin' ORDER BY created_at").all();return json({items:(result.results||[]).map(row=>({...row,permissions:safeJsonArray(row.admin_permissions_json)}))});}
      }
      if(request.method!=="POST"&&request.method!=="PATCH")return json({error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>({}));const allowedPermissions=["dashboard","products","catalog","homepage","members","orders","payments"];
      if(request.method==="PATCH"){
        const id=String(body.id||"");const permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(value=>allowedPermissions.includes(value)))]:null;
        if(!id||!permissions)return json({error:"invalid_staff_permissions"},400);
        const current=await env.DB.prepare("SELECT id,email FROM users WHERE id=? AND role='admin'").bind(id).first();if(!current)return json({error:"staff_not_found"},404);
        const actor=await getAdmin(request,env);if(actor?.id===id)return json({error:"cannot_edit_own_permissions"},400);
        await env.DB.prepare("UPDATE users SET admin_permissions_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='admin'").bind(JSON.stringify(permissions),id).run();return json({ok:true});
      }
      const email=String(body.email||"").trim().toLowerCase();const name=String(body.name||"").trim().slice(0,160);const permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(value=>allowedPermissions.includes(value)))]:[];
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||!permissions.length)return json({error:"staff_fields_required"},400);
      const exists=await env.DB.prepare("SELECT id FROM users WHERE email=? LIMIT 1").bind(email).first();if(exists)return json({error:"email_already_exists"},409);
      const id=crypto.randomUUID();const temporaryPassword=Array.from(crypto.getRandomValues(new Uint8Array(18)),byte=>byte.toString(36).padStart(2,"0")).join("").slice(0,24);
      await env.DB.prepare("INSERT INTO users (id,email,password_hash,name,role,must_change_password,admin_level,admin_permissions_json) VALUES (?,?,?,?,'admin',1,'admin',?)").bind(id,email,await hashPassword(temporaryPassword),name,JSON.stringify(["all"])).run();
      return json({ok:true,id,email,temporary_password:temporaryPassword,must_change_password:true},201);
    }

    if(path==="/api/admin/orders"){
      if(request.method==="GET"){
        const id=String(url.searchParams.get("id")||"");
        if(id){
          const order=await env.DB.prepare("SELECT o.*,u.name AS customer_name,u.email AS customer_email,u.phone AS customer_phone,pm.label AS payment_method_label FROM orders o LEFT JOIN users u ON u.id=o.user_id LEFT JOIN payment_methods pm ON pm.id=o.payment_method_id WHERE o.id=? OR o.order_number=? LIMIT 1").bind(id,id).first();if(!order)return json({error:"order_not_found"},404);
          const items=await env.DB.prepare("SELECT id,product_id,product_name_snapshot,option_snapshot_json,unit_price_cny,quantity,line_total_cny,image_url_snapshot FROM order_items WHERE order_id=?").bind(order.id).all();
          return json({order,items:items.results||[]});
        }
        const status=String(url.searchParams.get("status")||"");const paid=String(url.searchParams.get("payment_status")||"");
        const customerEmail=String(url.searchParams.get("customer")||"").trim().toLowerCase();
        let query="SELECT o.id,o.order_number,o.user_id,o.guest_email,o.locale,o.display_currency,o.total_cny,o.total_display_amount,o.status,o.payment_status,o.created_at,o.customer_snapshot_json,u.name AS account_name,u.email AS account_email,(SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) AS item_count,(SELECT json_group_array(json_object('name',i.product_name_snapshot,'quantity',i.quantity,'image_url',i.image_url_snapshot,'options',i.option_snapshot_json)) FROM order_items i WHERE i.order_id=o.id) AS items_json FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE 1=1";const binds=[];if(customerEmail){query+=" AND (lower(o.guest_email)=? OR lower(u.email)=?)";binds.push(customerEmail,customerEmail)}if(status){query+=" AND o.status=?";binds.push(status)}if(paid){query+=" AND o.payment_status=?";binds.push(paid)}query+=" ORDER BY o.created_at DESC LIMIT 200";const result=await env.DB.prepare(query).bind(...binds).all();return json({items:(result.results||[]).map(order=>({...order,customer_snapshot:parseI18nObject(order.customer_snapshot_json),items:safeJsonArray(order.items_json)}))});
      }
      if(request.method!=="PATCH")return json({error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>({}));const id=String(body.id||"");const status=String(body.status||"");const paymentStatus=String(body.payment_status||"");
      if(!id||!(["pending_payment","paid","processing","shipped","delivered","cancelled"].includes(status)||["unpaid","paid","refunded","failed"].includes(paymentStatus)))return json({error:"invalid_order_update"},400);
      const order=await env.DB.prepare("SELECT id,status,payment_status FROM orders WHERE id=?").bind(id).first();if(!order)return json({error:"order_not_found"},404);
      if(status&&status!==order.status)await env.DB.prepare("UPDATE orders SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,id).run();
      if(paymentStatus&&paymentStatus!==order.payment_status)await env.DB.prepare("UPDATE orders SET payment_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(paymentStatus,id).run();return json({ok:true});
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
      return new Response(JSON.stringify({ ok:true, must_change_password:!!admin.must_change_password }), {status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_admin="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800"}});
    }
    if (path === "/api/admin/me" && request.method === "GET") {
      const admin = await getAdmin(request,env);
      if (!admin) return json({error:"unauthorized"},401);
      const permissions=admin.admin_level==="super_admin"?["all"]:["dashboard","products","catalog","homepage","members","orders","payments"];
      return json({ok:true,email:admin.email,must_change_password:!!admin.must_change_password,admin_level:admin.admin_level||"super_admin",is_super_admin:(admin.admin_level||"super_admin")==="super_admin",permissions});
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
      return new Response(JSON.stringify({ok:true}),{status:200,headers:{...JSON_HEADERS,"set-cookie":"shop_admin=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"}});
    }
    if (path.startsWith("/api/admin")) return json({error:"not_found"},404);
    if(path==="/api/orders"&&request.method==="POST"){
      const body=await request.json().catch(()=>null);
      if(!body||typeof body!=="object")return json({error:"invalid_json"},400);
      const locale=SUPPORTED_LOCALES.includes(body.locale)?body.locale:"ko";
      const displayCurrency=["CNY","KRW","USD","THB","VND"].includes(body.display_currency)?body.display_currency:"KRW";
      const paymentMethodId=String(body.payment_method_id||"");
      if(paymentMethodId){const method=await env.DB.prepare("SELECT id FROM payment_methods WHERE id=? AND is_active=1").bind(paymentMethodId).first();if(!method)return json({error:"payment_method_unavailable"},409);}
      const rateRow=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='storefront_currency_settings' LIMIT 1").first();const markup=Math.max(50,Math.min(200,Number(parseJsonObject(rateRow?.value)?.markup_percent)||100));const baseRates={CNY:1,KRW:200,USD:0.14,THB:5,VND:3600};const rates=Object.fromEntries(Object.entries(baseRates).map(([code,rate])=>[code,rate*markup/100]));
      const customer=body.customer&&typeof body.customer==="object"?body.customer:{};
      const email=String(customer.email||"").trim().toLowerCase();
      const orderPassword=String(customer.order_password||"");
      if(orderPassword.length<6||orderPassword.length>128)return json({error:"order_password_length"},400);
      const name=String(customer.name||"").trim().slice(0,160);
      const phone=String(customer.phone||"").trim().slice(0,80);
      const postalCode=String(customer.postal_code||"").trim().slice(0,40);
      const country=String(customer.country||"").trim().slice(0,100);
      const address=String(customer.address||"").trim().slice(0,1000);
      const additional=String(customer.additional||"").trim().slice(0,1000);
      const addressImage=String(customer.address_image_data_url||"");
      const validAddressImage=addressImage.startsWith('data:image/jpeg;base64,')&&/^[A-Za-z0-9+/=]+$/.test(addressImage.slice(23))&&addressImage.length<=700000;
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||!phone||(!postalCode&&!validAddressImage)||(!address&&!validAddressImage))return json({error:"customer_details_required"},400);
      if(addressImage&&!validAddressImage)return json({error:"invalid_address_image"},400);
      const items=Array.isArray(body.items)?body.items.slice(0,20):[];
      if(!items.length)return json({error:"items_required"},400);
      const orderLines=[];let subtotal=0;
      for(const item of items){
        const productId=String(item?.product_id||"");
        const quantity=Math.trunc(Number(item?.quantity));
        if(!productId||!Number.isInteger(quantity)||quantity<1||quantity>20)return json({error:"invalid_order_item"},400);
        const product=await env.DB.prepare("SELECT id,name_i18n_json,summary_i18n_json,supplier_price_cny,sale_price_cny,discount_price_cny,show_sale_price,show_discount_price,stock_mode,(SELECT image_url FROM product_images i WHERE i.product_id=p.id ORDER BY i.is_primary DESC,i.sort_order LIMIT 1) AS image_url FROM products p WHERE p.id=? AND p.is_active=1 LIMIT 1").bind(productId).first();
        if(!product)return json({error:"product_unavailable",product_id:productId},409);
        const derived=extractKoreanShippingPrice(parseI18n(product.summary_i18n_json,"ko"));
        const salePrice=product.sale_price_cny??(derived===null?null:derived*2);
        const basePrice=product.show_discount_price&&product.discount_price_cny!==null?Number(product.discount_price_cny):(product.show_sale_price&&salePrice!==null?Number(salePrice):null);
        if(basePrice===null||!Number.isFinite(basePrice)||basePrice<0)return json({error:"product_price_unavailable",product_id:productId},409);
        const optionChoices=Array.isArray(item.options)?item.options.slice(0,20).map(String):[];
        const options=(await env.DB.prepare("SELECT o.id,o.name_i18n_json,v.value_i18n_json,v.price_delta_cny FROM product_options o LEFT JOIN option_values v ON v.option_id=o.id WHERE o.product_id=? ORDER BY o.sort_order,v.sort_order").bind(productId).all()).results||[];
        const optionSnapshot={};let optionDelta=0;
        const optionIds=[...new Set(options.map(option=>option.id))];
        if(optionChoices.length!==optionIds.length)return json({error:"product_options_required",product_id:productId},400);
        for(let index=0;index<optionIds.length;index++){
          const optionRows=options.filter(option=>option.id===optionIds[index]);
          const selectedValue=optionChoices[index];
          const match=optionRows.find(option=>parseI18n(option.value_i18n_json,locale)===selectedValue||parseI18n(option.value_i18n_json,"ko")===selectedValue);
          if(!match)return json({error:"invalid_product_option",product_id:productId},400);
          optionSnapshot[parseI18n(match.name_i18n_json,locale)||parseI18n(match.name_i18n_json,"ko")]=selectedValue;
          optionDelta+=Number(match.price_delta_cny||0);
        }
        const unitPrice=basePrice+optionDelta;
        orderLines.push({product_id:productId,name:parseI18n(product.name_i18n_json,locale)||parseI18n(product.name_i18n_json,"ko"),options:optionSnapshot,unit_price:unitPrice,quantity,line_total:unitPrice*quantity,image_url:product.image_url||null});
        subtotal+=unitPrice*quantity;
      }
      const orderId=crypto.randomUUID();
      const orderNumber="SHOP-"+new Date().toISOString().slice(0,10).replaceAll("-","")+"-"+crypto.randomUUID().slice(0,8).toUpperCase();
      const customerSnapshot={name,email,phone,postal_code:postalCode,country,address,address_image_data_url:validAddressImage?addressImage:null,additional,order_password_hash:await hashPassword(orderPassword)};
      const sessionCustomer=await getCustomer(request,env);
      let referralAgentId=null,referralCode=null,referralDiscount=0,referralCommission=0,referralDiscountCny=0;
      const enteredCode=String(body.referral_code||"").trim().toUpperCase();
      if(enteredCode){
        const match=await env.DB.prepare("SELECT rc.agent_user_id,rc.code FROM referral_codes rc JOIN users u ON u.id=rc.agent_user_id WHERE rc.code=? AND rc.is_active=1 AND u.is_referral_agent=1 LIMIT 1").bind(enteredCode).first();
        if(!match)return json({error:"invalid_referral_code"},400);
        const setting=await env.DB.prepare("SELECT value FROM shop_settings WHERE key='referral_settings' LIMIT 1").first();
        const config=parseJsonObject(setting?.value)||{};
        referralAgentId=match.agent_user_id;referralCode=match.code;
        referralDiscount=Math.max(0,Math.min(50,Number(config.discount_rate??3)));
        referralCommission=Math.max(0,Math.min(50,Number(config.commission_rate??5)));
        referralDiscountCny=Math.round(subtotal*referralDiscount)/100;
        subtotal=Math.max(0,subtotal-referralDiscountCny);
      }
      const statements=[env.DB.prepare("INSERT INTO orders (id,order_number,user_id,guest_email,locale,display_currency,base_currency,exchange_rate,subtotal_cny,shipping_fee_cny,total_cny,total_display_amount,status,payment_status,payment_method_id,customer_snapshot_json,referral_code,referral_agent_user_id,referral_discount_rate,referral_commission_rate,referral_discount_cny,referral_commission_cny) VALUES (?,?,?,?,?,'CNY',?, ?,?,?,?,?,'pending_payment','unpaid',?,?,?,?,?,?,?,?)").bind(orderId,orderNumber,sessionCustomer?.id||null,sessionCustomer?null:email,locale,displayCurrency,rates[displayCurrency],subtotal+referralDiscountCny,0,subtotal,subtotal*rates[displayCurrency],paymentMethodId||null,JSON.stringify(customerSnapshot),referralCode,referralAgentId,referralDiscount,referralCommission,referralDiscountCny,referralAgentId?Math.round(subtotal*referralCommission)/100:0)];
      for(const line of orderLines)statements.push(env.DB.prepare("INSERT INTO order_items (id,order_id,product_id,product_name_snapshot,option_snapshot_json,unit_price_cny,quantity,line_total_cny,image_url_snapshot) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),orderId,line.product_id,line.name,JSON.stringify(line.options),line.unit_price,line.quantity,line.line_total,line.image_url));
      await env.DB.batch(statements);
      return json({ok:true,order_id:orderId,order_number:orderNumber,total_cny:subtotal,total_display_amount:subtotal*rates[displayCurrency],display_currency:displayCurrency,payment_status:"unpaid"},201);
    }
    if (path.startsWith("/api/orders") || path.startsWith("/api/payments") || path.startsWith("/api/shipping")) {
      return json({ error: "not_configured", message: "This endpoint is disabled until its production service is configured." }, 503);
    }

    if (path.startsWith("/api/")) return json({ error: "not_found" }, 404);
    return env.ASSETS.fetch(request);
}

function safeJsonArray(value){try{const parsed=JSON.parse(value||"[]");return Array.isArray(parsed)?parsed:[];}catch{return [];}}

function normalizeI18n(value){
  const source = typeof value === "string" ? {ko:value} : value&&typeof value === "object" ? value : {};
  return Object.fromEntries(SUPPORTED_LOCALES.map(locale=>[locale,String(source[locale]||"").trim().slice(0,10000)]));
}

function sanitizeRichHtml(value){
  let html=String(value||"").slice(0,30000).replace(/<(script|style|iframe|object|svg|math)[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  const safeStyle=(raw)=>String(raw||"").split(";").map(rule=>{const colon=rule.indexOf(":");if(colon<0)return "";const key=rule.slice(0,colon).trim().toLowerCase(),val=rule.slice(colon+1).trim();if(key==="font-size"&&/^(?:[8-9]|[1-3][0-9]|4[0-8])(?:px|pt)$/.test(val))return key+":"+val;if(key==="color"&&/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(val))return key+":"+val;if(key==="text-align"&&/^(left|center|right|justify)$/.test(val.toLowerCase()))return key+":"+val.toLowerCase();if(key==="font-weight"&&/^(normal|bold|[1-9]00)$/.test(val.toLowerCase()))return key+":"+val.toLowerCase();if(key==="font-style"&&/^(normal|italic)$/.test(val.toLowerCase()))return key+":"+val.toLowerCase();if(key==="text-decoration"&&/^(none|underline|line-through)$/.test(val.toLowerCase()))return key+":"+val.toLowerCase();if(key==="line-height"&&/^(?:1(?:\.[0-9]{1,2})?|2(?:\.[0-5]{1,2})?)$/.test(val))return key+":"+val;return "";}).filter(Boolean).join(";");
  html=html.replace(/<\/?([a-z0-9]+)\b([^>]*)>/gi,(tag,name,attributes)=>{
    const lower=name.toLowerCase();
    if(!["p","div","h2","h3","span","br","strong","b","em","i","u","ul","ol","li","blockquote","a"].includes(lower))return "";
    if(tag.startsWith("</"))return lower==="br"?"":"</"+lower+">";
    if(lower==="a"){
      const href=attributes.match(/\bhref\s*=\s*(["\x27])(.*?)\1/i)?.[2]||"";
      if(!/^https:\/\//i.test(href))return "<a>";
      return "<a href=\""+href.replace(/["<>]/g,"")+"\" target=\"_blank\" rel=\"noopener noreferrer\">";
    }
    const styleMatch=attributes.match(/\bstyle\s*=\s*(["\x27])(.*?)\1/i);
    const style=safeStyle(styleMatch?.[2]||"");
    const styleAttr=style?" style=\""+style+"\"":"";
    return lower==="br"?"<br>":"<"+lower+styleAttr+">";
  });
  return html;
}
function plainTextToRichHtml(value){return String(value||"").split(/\r?\n/).map(line=>`<p>${line.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</p>`).join("");}

function normalizeDescriptionI18n(value, fallback=""){
  const source=value&&typeof value==="object"?value:{};
  const output=Object.fromEntries(SUPPORTED_LOCALES.map(locale=>[locale,sanitizeRichHtml(source[locale]||"")]));
  if(!output.ko)output.ko=sanitizeRichHtml(fallback);
  return output;
}

function parseI18nExactLocale(value, locale) {
  try { const parsed = JSON.parse(value || "{}"); return typeof parsed[locale] === "string" ? parsed[locale] : ""; } catch { return ""; }
}

function parseI18n(value, locale) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed[locale] || parsed.en || parsed.ko || "";
  } catch {
    return "";
  }
}

function parseI18nObject(value){
  try{const parsed=JSON.parse(value||"{}");return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed:{ };}catch{return {};}
}

function parseJsonObject(value){return parseI18nObject(value);}

function extractKoreanShippingPrice(value){
  const label="\uD55C\uAD6D\uBC30\uC1A1\uD0DD\uD3EC";
  const match=String(value||"").match(new RegExp(label+"\\s*:\\s*([0-9][0-9,]*)\\s*"+String.fromCharCode(0xC6D0)+"?"));
  if(!match)return null;
  const amount=Number(match[1].replace(/,/g,""));
  return Number.isSafeInteger(amount)&&amount>=0?amount:null;
}

async function getCustomer(request,env){
  const token=cookieValue(request.headers.get("Cookie")||"","shop_session");
  if(!token)return null;
  const hash=await sha256(token);
  return await env.DB.prepare("SELECT u.id,u.email,u.name,u.phone,u.postal_code,u.address1,u.address2,u.preferred_locale,u.preferred_currency,u.is_referral_agent FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='customer' LIMIT 1").bind(hash,new Date().toISOString()).first();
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
  try{return await env.DB.prepare("SELECT u.id,u.email,u.password_hash,u.must_change_password,u.admin_permissions_json,u.admin_level FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='admin' LIMIT 1").bind(hash,new Date().toISOString()).first();}
  catch(error){if(!String(error?.message||error).includes("admin_permissions_json")&&!String(error?.message||error).includes("admin_level"))throw error;const admin=await env.DB.prepare("SELECT u.id,u.email,u.password_hash,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role='admin' LIMIT 1").bind(hash,new Date().toISOString()).first();return admin?{...admin,admin_permissions_json:'["all"]',admin_level:"super_admin"}:null;}
}

function adminPermissionForPath(path){
  if(path==="/api/admin/overview")return "dashboard";
  if(path.startsWith("/api/admin/products")||path.startsWith("/api/admin/yupoo")||path==="/api/admin/translate"||path.startsWith("/api/admin/localization"))return "products";
  if(path.startsWith("/api/admin/categories"))return "catalog";
  if(path.startsWith("/api/admin/home-layout"))return "homepage";
  if(path.startsWith("/api/admin/members"))return "members";
  if(path.startsWith("/api/admin/orders"))return "orders";
  if(path.startsWith("/api/admin/payment-methods"))return "payments";
  if(path.startsWith("/api/admin/staff"))return "staff";
  if(path.startsWith("/api/admin/referral-settings"))return "members";
  if(path.startsWith("/api/admin/storefront-config")||path.startsWith("/api/admin/shipping-page"))return "homepage";
  return "dashboard";
}
