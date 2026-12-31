-- Additive, idempotent indexes for frequent SHOP reads.
-- This migration does not insert, update, or delete product/customer/order rows.
CREATE INDEX IF NOT EXISTS idx_product_images_product_primary_sort
  ON product_images(product_id, is_primary DESC, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_product_options_product_sort
  ON product_options(product_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_option_values_option_sort
  ON option_values(option_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_likes_user_created
  ON likes(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_likes_user_product
  ON likes(user_id, product_id);

CREATE INDEX IF NOT EXISTS idx_sessions_token_expires
  ON sessions(token_hash, expires_at);

CREATE INDEX IF NOT EXISTS idx_products_active_catalog
  ON products(is_active, is_featured DESC, sales_count DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_category_active_catalog
  ON products(category_id, is_active, is_featured DESC, sales_count DESC, created_at DESC);
