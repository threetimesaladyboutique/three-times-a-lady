ALTER TABLE orders ADD COLUMN checkout_token TEXT;
CREATE UNIQUE INDEX orders_checkout_token ON orders (checkout_token) WHERE checkout_token IS NOT NULL;
