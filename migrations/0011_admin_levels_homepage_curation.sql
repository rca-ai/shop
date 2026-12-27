ALTER TABLE users ADD COLUMN admin_level TEXT NOT NULL DEFAULT 'normal'
  CHECK (admin_level IN ('super_admin','admin','normal'));

UPDATE users SET admin_level='super_admin' WHERE role='admin';

CREATE TABLE IF NOT EXISTS homepage_section_settings (
  section_key TEXT PRIMARY KEY REFERENCES homepage_sections(section_key) ON DELETE CASCADE,
  settings_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO homepage_sections (id,section_key,title_i18n_json,sort_order,is_active) VALUES
('home-liked','likes','{"ko":"관심 상품","en":"Most loved","th":"สินค้าที่ถูกใจ","vi":"Sản phẩm được yêu thích","zh":"热门收藏"}',3,1);
UPDATE homepage_sections SET sort_order=4 WHERE section_key='catalog';
