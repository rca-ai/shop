ALTER TABLE users ADD COLUMN is_referral_agent INTEGER NOT NULL DEFAULT 0 CHECK(is_referral_agent IN (0,1));
ALTER TABLE orders ADD COLUMN referral_code TEXT;
ALTER TABLE orders ADD COLUMN referral_agent_user_id TEXT REFERENCES users(id);
ALTER TABLE orders ADD COLUMN referral_discount_rate REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN referral_commission_rate REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN referral_discount_cny REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN referral_commission_cny REAL NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS referral_codes (
  id TEXT PRIMARY KEY,
  agent_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_referral_codes_agent ON referral_codes(agent_user_id,is_active);
CREATE INDEX IF NOT EXISTS idx_orders_referral_agent ON orders(referral_agent_user_id,created_at);
INSERT OR IGNORE INTO shop_settings(key,value) VALUES
('referral_settings','{"commission_rate":5,"discount_rate":3}'),
('shipping_page','{"title":"배송정보","html":"<h2>배송 진행 단계</h2><ol><li><strong>주문입력</strong> — 상품과 배송 정보를 입력해 주문을 접수합니다.</li><li><strong>입금</strong> — 주문 금액을 확인하고 결제를 완료합니다.</li><li><strong>현지선적</strong> — 상품을 준비해 현지에서 선적합니다.</li><li><strong>수령</strong> — 배송된 상품을 전달받습니다.</li></ol>"}');

INSERT INTO shop_settings(key,value,updated_at) VALUES
('homepage_footer','{"copy_i18n_json":{"ko":"","en":"","th":"","vi":"","zh":""},"links_i18n_json":{"ko":"© 2026 SHOP","en":"© 2026 SHOP","th":"© 2026 SHOP","vi":"© 2026 SHOP","zh":"© 2026 SHOP"}}',CURRENT_TIMESTAMP)
ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP;
