ALTER TABLE orders ADD COLUMN tax_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN tax_how TEXT NOT NULL DEFAULT '';
UPDATE settings SET value = json_set(value, '$.collect_sales_tax', json('true')) WHERE key = 'fulfillment' AND json_valid(value);
