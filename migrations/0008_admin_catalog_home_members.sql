-- Add administrator-managed member tiers and storefront section layout.
ALTER TABLE users ADD COLUMN member_tier TEXT NOT NULL DEFAULT 'regular'
  CHECK (member_tier IN ('regular','silver','gold','vip'));

CREATE TABLE IF NOT EXISTS homepage_sections (
  id TEXT PRIMARY KEY,
  section_key TEXT NOT NULL UNIQUE,
  title_i18n_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO homepage_sections (id,section_key,title_i18n_json,sort_order,is_active) VALUES
('home-hero','hero','{"ko":"마음에 드는 상품을 만나보세요.","en":"Discover something you love.","th":"ค้นพบสินค้าที่คุณชอบ","vi":"Khám phá sản phẩm bạn yêu thích","zh":"发现你喜欢的商品"}',1,1),
('home-featured','featured','{"ko":"추천 상품","en":"Best sellers","th":"สินค้าขายดี","vi":"Sản phẩm bán chạy","zh":"热销商品"}',2,1),
('home-catalog','catalog','{"ko":"전체 상품","en":"Explore all products","th":"เลือกชมสินค้าทั้งหมด","vi":"Khám phá tất cả sản phẩm","zh":"浏览全部商品"}',3,1);
