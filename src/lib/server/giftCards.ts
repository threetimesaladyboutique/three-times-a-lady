export const GIFT_MIN_CENTS = 1000;
export const GIFT_MAX_CENTS = 50000;
export const GIFT_PRESETS = [2500, 5000, 7500, 10000];
export const STALE_HOLD_MINUTES = 30;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type GiftCardStatus = 'pending' | 'active' | 'void';

export type GiftCard = {
  id: number;
  code: string;
  amount_cents: number;
  balance_cents: number;
  status: GiftCardStatus;
  bought_by: string;
  bought_email: string;
  to_name: string;
  message: string;
  note: string;
  order_id: number | null;
  created_at: string;
  activated_at: string | null;
  voided_at: string | null;
  void_reason: string;
  is_test: number;
};

export type GiftCardUse = {
  order_number: string;
  order_status: string;
  amount_cents: number;
  created_at: string;
  released_at: string | null;
};

export class GiftCardProblem extends Error {}

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `GIFT-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function cleanCode(raw: string): string {
  const bare = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^GIFT/, '');
  if (bare.length !== 12) return '';
  return `GIFT-${bare.slice(0, 4)}-${bare.slice(4, 8)}-${bare.slice(8, 12)}`;
}

export function maskCode(code: string): string {
  return `GIFT-••••-••••-${code.slice(-4)}`;
}

export function giftAmountCents(raw: unknown): number | null {
  const text = String(raw ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents >= GIFT_MIN_CENTS && cents <= GIFT_MAX_CENTS ? cents : null;
}

export async function findCard(db: D1Database, code: string): Promise<GiftCard | null> {
  const clean = cleanCode(code);
  return clean ? db.prepare('SELECT * FROM gift_cards WHERE code = ?').bind(clean).first<GiftCard>() : null;
}

export async function cardForOrder(db: D1Database, orderId: number): Promise<GiftCard | null> {
  return db.prepare('SELECT * FROM gift_cards WHERE order_id = ? ORDER BY id LIMIT 1').bind(orderId).first<GiftCard>();
}

export function cardProblem(card: GiftCard | null): string | null {
  if (!card) return 'We couldn’t find that gift card code. Please check it and try again.';
  if (card.status === 'void') return 'That gift card can’t be used. Please call the store.';
  if (card.status !== 'active') return 'That gift card isn’t paid for yet.';
  if (card.balance_cents <= 0) return 'That gift card has no balance left.';
  return null;
}

export function testCardProblem(card: GiftCard, testOrder: boolean): string | null {
  return card.is_test === 1 && !testOrder ? 'That gift card was made while the store was in test mode, so it can’t pay for a real order.' : null;
}

async function insertCard(
  db: D1Database,
  fields: {
    amount_cents: number;
    status: GiftCardStatus;
    bought_by?: string;
    bought_email?: string;
    to_name?: string;
    message?: string;
    note?: string;
    order_id?: number | null;
    is_test?: boolean;
  },
): Promise<GiftCard> {
  for (let tries = 0; tries < 5; tries++) {
    const code = newCode();
    const made = await db
      .prepare(
        `INSERT OR IGNORE INTO gift_cards (code, amount_cents, balance_cents, status, bought_by, bought_email, to_name, message, note, order_id, is_test, activated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'active' THEN datetime('now') END) RETURNING *`,
      )
      .bind(
        code,
        fields.amount_cents,
        fields.amount_cents,
        fields.status,
        fields.bought_by ?? '',
        fields.bought_email ?? '',
        fields.to_name ?? '',
        fields.message ?? '',
        fields.note ?? '',
        fields.order_id ?? null,
        fields.is_test ? 1 : 0,
        fields.status,
      )
      .first<GiftCard>();
    if (made) return made;
  }
  throw new Error('Could not make a unique gift card code.');
}

export function pendingCardFor(
  db: D1Database,
  orderId: number,
  amountCents: number,
  isTest: boolean,
  who: {
    bought_by: string;
    bought_email: string;
    to_name: string;
    message: string;
  },
): Promise<GiftCard> {
  return insertCard(db, {
    amount_cents: amountCents,
    status: 'pending',
    order_id: orderId,
    is_test: isTest,
    ...who,
  });
}

export async function issueCard(db: D1Database, amountCents: number, toName: string, note: string, isTest = false): Promise<GiftCard> {
  if (!Number.isInteger(amountCents) || amountCents < 100 || amountCents > GIFT_MAX_CENTS) throw new GiftCardProblem(`A gift card can be from $1 to $${GIFT_MAX_CENTS / 100}.`);
  return insertCard(db, {
    amount_cents: amountCents,
    status: 'active',
    to_name: toName.trim().slice(0, 80),
    note: note.trim().slice(0, 300),
    is_test: isTest,
  });
}

export function activateStatement(db: D1Database, orderId: number): D1PreparedStatement {
  return db
    .prepare("UPDATE gift_cards SET status = 'active', activated_at = datetime('now') WHERE order_id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('paid', 'picked_up'))")
    .bind(orderId, orderId);
}

export async function releaseStaleHolds(db: D1Database, cardId: number): Promise<number[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT o.id FROM gift_card_uses u JOIN orders o ON o.id = u.order_id
       WHERE u.card_id = ? AND u.released_at IS NULL AND o.status = 'pending_payment' AND o.created_at <= datetime('now', ?)`,
    )
    .bind(cardId, `-${STALE_HOLD_MINUTES} minutes`)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

export async function holdCard(db: D1Database, cardId: number, orderId: number, amountCents: number): Promise<boolean> {
  if (amountCents <= 0) return true;
  const [used] = await db.batch([
    db
      .prepare("INSERT INTO gift_card_uses (card_id, order_id, amount_cents) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM gift_cards WHERE id = ? AND status = 'active' AND balance_cents >= ?)")
      .bind(cardId, orderId, amountCents, cardId, amountCents),
    db.prepare("UPDATE gift_cards SET balance_cents = balance_cents - ? WHERE id = ? AND status = 'active' AND balance_cents >= ?").bind(amountCents, cardId, amountCents),
  ]);
  return used.meta.changes === 1;
}

export function releaseStatements(db: D1Database, orderId: number): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE gift_cards SET balance_cents = balance_cents + (SELECT COALESCE(SUM(amount_cents), 0) FROM gift_card_uses WHERE card_id = gift_cards.id AND order_id = ? AND released_at IS NULL)
         WHERE id IN (SELECT card_id FROM gift_card_uses WHERE order_id = ? AND released_at IS NULL) AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled')`,
      )
      .bind(orderId, orderId, orderId),
    db
      .prepare("UPDATE gift_card_uses SET released_at = datetime('now') WHERE order_id = ? AND released_at IS NULL AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled')")
      .bind(orderId, orderId),
  ];
}

export async function voidCard(db: D1Database, code: string, reason: string): Promise<GiftCard> {
  const card = await findCard(db, code);
  if (!card) throw new GiftCardProblem(`There is no gift card ${code}.`);
  if (card.status === 'void') return card;
  if (card.status === 'pending') throw new GiftCardProblem('That gift card hasn’t been paid for yet.');
  await db
    .prepare("UPDATE gift_cards SET status = 'void', voided_at = datetime('now'), void_reason = ? WHERE id = ? AND status = 'active'")
    .bind(reason.trim().slice(0, 300) || 'Voided by the store.', card.id)
    .run();
  return (await findCard(db, card.code))!;
}

export async function listCards(db: D1Database, search = '', limit = 100): Promise<GiftCard[]> {
  const q = search.trim();
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const stmt = q
    ? db
        .prepare("SELECT * FROM gift_cards WHERE status != 'pending' AND (code LIKE ? OR bought_by LIKE ? OR bought_email LIKE ? OR to_name LIKE ? OR note LIKE ?) ORDER BY id DESC LIMIT ?")
        .bind(like, like, like, like, like, limit)
    : db.prepare("SELECT * FROM gift_cards WHERE status != 'pending' ORDER BY id DESC LIMIT ?").bind(limit);
  return (await stmt.all<GiftCard>()).results;
}

export async function cardUses(db: D1Database, cardIds: number[]): Promise<Map<number, GiftCardUse[]>> {
  const out = new Map<number, GiftCardUse[]>();
  if (cardIds.length === 0) return out;
  const { results } = await db
    .prepare(
      `SELECT u.card_id, o.number AS order_number, o.status AS order_status, u.amount_cents, u.created_at, u.released_at
       FROM gift_card_uses u JOIN orders o ON o.id = u.order_id WHERE u.card_id IN (${cardIds.map(() => '?').join(',')}) ORDER BY u.id`,
    )
    .bind(...cardIds)
    .all<GiftCardUse & { card_id: number }>();
  for (const { card_id, ...use } of results) out.set(card_id, [...(out.get(card_id) ?? []), use]);
  return out;
}
