-- Store product description markup for every supported storefront language.
ALTER TABLE products ADD COLUMN description_i18n_json TEXT NOT NULL DEFAULT '{}';
UPDATE products
SET description_i18n_json = json_object('ko', description_html)
WHERE description_html <> '';
