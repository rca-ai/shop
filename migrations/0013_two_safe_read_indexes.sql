-- Two additive indexes approved for the SHOP read optimization.
-- No product, image, customer, or order rows are inserted, updated, or deleted.
CREATE INDEX IF NOT EXISTS idx_product_images_prod_order
  ON product_images (product_id, is_primary DESC, sort_order, image_url);

CREATE INDEX IF NOT EXISTS idx_products_created_slug
  ON products (created_at DESC, slug);
