PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS shop_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  email_verified_at TEXT,
  name TEXT,
  nickname TEXT,
  phone TEXT,
  postal_code TEXT,
  address1 TEXT,
  address2 TEXT,
  extra_fields_json TEXT NOT NULL DEFAULT '{}',
  preferred_locale TEXT NOT NULL DEFAULT 'ko',
  preferred_currency TEXT NOT NULL DEFAULT 'KRW',
  role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS email_verifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES categories(id),
  name_i18n_json TEXT NOT NULL DEFAULT '{}',
  slug TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  category_id TEXT REFERENCES categories(id),
  name_i18n_json TEXT NOT NULL DEFAULT '{}',
  slug TEXT NOT NULL UNIQUE,
  summary_i18n_json TEXT NOT NULL DEFAULT '{}',
  description_html TEXT NOT NULL DEFAULT '',
  supplier_price_cny REAL,
  sale_price_cny REAL,
  discount_price_cny REAL,
  show_supplier_price INTEGER NOT NULL DEFAULT 0,
  show_sale_price INTEGER NOT NULL DEFAULT 1,
  show_discount_price INTEGER NOT NULL DEFAULT 1,
  stock_mode TEXT NOT NULL DEFAULT 'tracked' CHECK(stock_mode IN ('tracked','untracked')),
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sales_count INTEGER NOT NULL DEFAULT 0,
  likes_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL,
  alt_i18n_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_options (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name_i18n_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  required INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS option_values (
  id TEXT PRIMARY KEY,
  option_id TEXT NOT NULL REFERENCES product_options(id) ON DELETE CASCADE,
  value_i18n_json TEXT NOT NULL DEFAULT '{}',
  price_delta_cny REAL NOT NULL DEFAULT 0,
  stock_quantity INTEGER,
  sku TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  id TEXT PRIMARY KEY,
  base_currency TEXT NOT NULL DEFAULT 'CNY',
  quote_currency TEXT NOT NULL,
  rate REAL NOT NULL CHECK(rate > 0),
  source TEXT NOT NULL DEFAULT 'manual',
  effective_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY,
  method_type TEXT NOT NULL CHECK(method_type IN ('bank_transfer','qr')),
  label TEXT NOT NULL,
  bank_name TEXT,
  account_number TEXT,
  account_holder TEXT,
  qr_image_url TEXT,
  instructions_html TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'CNY',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users(id),
  guest_email TEXT,
  guest_password_hash TEXT,
  locale TEXT NOT NULL DEFAULT 'ko',
  display_currency TEXT NOT NULL DEFAULT 'KRW',
  base_currency TEXT NOT NULL DEFAULT 'CNY',
  exchange_rate REAL NOT NULL DEFAULT 1,
  subtotal_cny REAL NOT NULL DEFAULT 0,
  shipping_fee_cny REAL NOT NULL DEFAULT 0,
  total_cny REAL NOT NULL DEFAULT 0,
  total_display_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_method_id TEXT REFERENCES payment_methods(id),
  customer_snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id),
  product_name_snapshot TEXT NOT NULL,
  option_snapshot_json TEXT NOT NULL DEFAULT '{}',
  unit_price_cny REAL NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  line_total_cny REAL NOT NULL,
  image_url_snapshot TEXT
);

CREATE TABLE IF NOT EXISTS shipping (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  carrier_name TEXT,
  tracking_number TEXT,
  tracking_url TEXT,
  status TEXT NOT NULL DEFAULT 'not_shipped',
  last_checked_at TEXT,
  raw_status TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS likes (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  visitor_key_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id, is_active, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_guest ON orders(guest_email, order_number);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_shipping_tracking ON shipping(tracking_number);
CREATE INDEX IF NOT EXISTS idx_exchange_rates_currency ON exchange_rates(quote_currency, effective_at);
