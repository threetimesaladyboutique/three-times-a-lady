CREATE TABLE IF NOT EXISTS old_slugs (
  slug TEXT PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO old_slugs (slug, product_id)
  SELECT slug, id FROM products
  WHERE slug = 'test-purse-do-not-buy' AND name = 'GG Luxury Inspired Crossbody'
    AND NOT EXISTS (SELECT 1 FROM products q WHERE q.slug = 'gg-luxury-inspired-crossbody');
UPDATE products SET slug = 'gg-luxury-inspired-crossbody'
  WHERE slug = 'test-purse-do-not-buy' AND name = 'GG Luxury Inspired Crossbody'
    AND NOT EXISTS (SELECT 1 FROM products q WHERE q.slug = 'gg-luxury-inspired-crossbody');
