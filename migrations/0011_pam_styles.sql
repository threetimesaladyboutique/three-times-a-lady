INSERT INTO categories (parent_id, name, slug, sort)
SELECT (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1), 'Topanga', 'topanga', (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories)
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE lower(name) = 'topanga' OR slug = 'topanga');
INSERT INTO categories (parent_id, name, slug, sort)
SELECT (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1), 'Jewelry', 'jewelry', (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories)
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE lower(name) = 'jewelry' OR slug = 'jewelry');
INSERT INTO categories (parent_id, name, slug, sort)
SELECT (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1), 'Accessories', 'accessories', (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories)
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE lower(name) = 'accessories' OR slug = 'accessories');
INSERT INTO categories (parent_id, name, slug, sort)
SELECT (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1), 'Shoes', 'shoes', (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories)
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE lower(name) = 'shoes' OR slug = 'shoes');
INSERT INTO categories (parent_id, name, slug, sort)
SELECT (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1), 'Clearance', 'clearance', (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories)
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE lower(name) = 'clearance' OR slug = 'clearance');
