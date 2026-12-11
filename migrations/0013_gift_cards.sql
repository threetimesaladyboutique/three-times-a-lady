CREATE TABLE gift_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  balance_cents INTEGER NOT NULL CHECK (balance_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'void')),
  bought_by TEXT NOT NULL DEFAULT '',
  bought_email TEXT NOT NULL DEFAULT '',
  to_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES orders(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  activated_at TEXT,
  voided_at TEXT,
  void_reason TEXT NOT NULL DEFAULT '',
  is_test INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX gift_cards_order ON gift_cards(order_id);

CREATE TABLE gift_card_uses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES gift_cards(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  released_at TEXT
);
CREATE INDEX gift_card_uses_card ON gift_card_uses(card_id);
CREATE INDEX gift_card_uses_order ON gift_card_uses(order_id);

ALTER TABLE orders ADD COLUMN kind TEXT NOT NULL DEFAULT 'goods';
ALTER TABLE orders ADD COLUMN gift_card_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN provider_link_id TEXT;
