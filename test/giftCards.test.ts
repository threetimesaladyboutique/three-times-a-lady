import { describe, expect, it, vi, afterEach } from "vitest";
import { actions as checkoutActions } from "../src/routes/checkout/+page.server";
import { actions as giftActions } from "../src/routes/gift-cards/+page.server";
import {
  actions as giftAdminActions,
  load as giftAdminLoad,
} from "../src/routes/admin/gift-cards/+page.server";
import { parseBag } from "$lib/server/bag";
import {
  cardForOrder,
  cleanCode,
  findCard,
  giftAmountCents,
  holdCard,
  issueCard,
  voidCard,
} from "$lib/server/giftCards";
import {
  findOrderById,
  markPaid,
  moveOrder,
  ownerOrder,
  stepBefore,
} from "$lib/server/orders";
import { createPaymentLink } from "$lib/server/square";
import { DEFAULT_SETTINGS, type Settings } from "$lib/settings";
import { db, makePurse, store } from "./helpers";

const giftOn: Settings = {
  ...DEFAULT_SETTINGS,
  store: { ...DEFAULT_SETTINGS.store, gift_cards_on: true },
};
const testEnv = { ...store, PAYMENT_DRIVER: "test", SQUARE_ACCESS_TOKEN: "" };
const shopper: [string, string][] = [
  ["customer_name", "Dana Smith"],
  ["email", "dana@example.com"],
  ["phone", "870-555-0100"],
];

type Act = (e: unknown) => Promise<unknown>;

async function act(
  action: unknown,
  fields: [string, string][],
  opts: { bag?: string; env?: object; s?: Settings; owner?: boolean } = {},
) {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const cookies = { set: vi.fn(), delete: vi.fn(), get: vi.fn() };
  const event = {
    request: new Request("https://shop.example/x", { method: "POST", body }),
    locals: {
      db,
      settings: opts.s ?? giftOn,
      bag: parseBag(opts.bag ?? ""),
      owner: opts.owner ?? false,
    },
    platform: { env: opts.env ?? testEnv },
    cookies,
    url: new URL("https://shop.example/checkout"),
  };
  try {
    return {
      result: (await (action as Act)(event)) as {
        status?: number;
        data?: Record<string, unknown>;
      } & Record<string, unknown>,
      cookies,
    };
  } catch (thrown) {
    const r = thrown as { status?: number; location?: string };
    if (r.location) return { redirect: r.location, cookies };
    throw thrown;
  }
}

const orderFrom = async (location: string) => {
  const number = decodeURIComponent(location.split("?")[0].split("/").at(-1)!);
  return (await ownerOrder(db, number))!;
};

afterEach(() => vi.restoreAllMocks());

describe("gift card codes and amounts", () => {
  it("reads codes however they are typed and refuses amounts out of range", () => {
    expect(cleanCode(" gift abcd-efgh 2345 ")).toBe("GIFT-ABCD-EFGH-2345");
    expect(cleanCode("ABCDEFGH2345")).toBe("GIFT-ABCD-EFGH-2345");
    expect(cleanCode("GIFT-ABC")).toBe("");
    expect(giftAmountCents("$50")).toBe(5000);
    expect(giftAmountCents("25.50")).toBe(2550);
    expect(giftAmountCents("5")).toBeNull();
    expect(giftAmountCents("501")).toBeNull();
    expect(giftAmountCents("ten")).toBeNull();
  });
});

describe("buying a gift card", () => {
  it("makes a pending card that turns on when paid and closes its order", async () => {
    const { redirect } = await act(giftActions.buy, [
      ["amount", "50"],
      ["to_name", "Mom"],
      ["message", "Love you"],
      ...shopper,
    ]);
    expect(redirect).toMatch(/^\/pay\/test\//);
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      kind: "gift_card",
      total_cents: 5000,
      tax_cents: 0,
      ship: false,
    });
    expect(order.items.map((i) => i.name)).toEqual(["Digital gift card ($50)"]);
    const pending = (await cardForOrder(db, order.id))!;
    expect(pending).toMatchObject({
      status: "pending",
      balance_cents: 5000,
      to_name: "Mom",
      bought_email: "dana@example.com",
    });
    expect(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", pending.code]],
          { bag: `${await makePurse()}:1` },
        )
      ).result?.data?.errors,
    ).toMatchObject({ gift_code: "That gift card isn’t paid for yet." });
    expect(await markPaid(db, order, "test-1")).toBe(true);
    expect(await cardForOrder(db, order.id)).toMatchObject({
      status: "active",
      balance_cents: 5000,
    });
    expect((await findOrderById(db, order.id))!.status).toBe("picked_up");
  });

  it("refuses a bad amount and is closed when gift cards are off", async () => {
    const { result } = await act(giftActions.buy, [
      ["amount", "other"],
      ["other_amount", "3"],
      ...shopper,
    ]);
    expect(result?.status).toBe(422);
    expect(result?.data?.errors).toHaveProperty("amount");
    await expect(
      act(giftActions.buy, [["amount", "50"], ...shopper], {
        s: DEFAULT_SETTINGS,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("checks a balance", async () => {
    const card = await issueCard(db, 3000, "", "");
    expect(
      (await act(giftActions.balance, [["code", card.code.toLowerCase()]]))
        .result,
    ).toMatchObject({ balance: 3000, balanceFor: card.code });
    expect(
      (await act(giftActions.balance, [["code", "GIFT-AAAA-AAAA-AAAA"]])).result
        ?.status,
    ).toBe(422);
  });
});

describe("paying with a gift card", () => {
  it("takes part of the total off and leaves the rest for the card checkout", async () => {
    const card = await issueCard(db, 2000, "", "");
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect } = await act(
      checkoutActions.default,
      [...shopper, ["gift_code", card.code]],
      { bag: `${purse}:1` },
    );
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      gift_card_cents: 2000,
      total_cents: 2800,
      subtotal_cents: 4800,
      payment_driver: "test",
    });
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
  });

  it("pays the whole order from the card, keeps the rest of the balance, and skips the card checkout", async () => {
    const card = await issueCard(db, 10000, "", "");
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect, cookies } = await act(
      checkoutActions.default,
      [...shopper, ["gift_code", card.code]],
      { bag: `${purse}:1` },
    );
    expect(redirect).toMatch(/^\/order\//);
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      status: "paid",
      payment_driver: "gift_card",
      gift_card_cents: 4800,
      total_cents: 0,
    });
    expect(cookies.delete).toHaveBeenCalled();
    expect((await findCard(db, card.code))!.balance_cents).toBe(5200);
  });

  it("refuses a voided, empty or unknown card and keeps the bag", async () => {
    const purse = await makePurse();
    const voided = await issueCard(db, 1000, "", "");
    await voidCard(db, voided.code, "lost");
    for (const [code, words] of [
      [voided.code, "can’t be used"],
      ["GIFT-ZZZZ-ZZZZ-ZZZZ", "couldn’t find"],
    ]) {
      const { result } = await act(
        checkoutActions.default,
        [...shopper, ["gift_code", code]],
        { bag: `${purse}:1` },
      );
      expect(result?.status).toBe(422);
      expect(
        String((result?.data?.errors as Record<string, string>).gift_code),
      ).toContain(words);
    }
  });

  it("puts the balance back when the checkout is cancelled or the order is cancelled, and won’t undo that cancel", async () => {
    const card = await issueCard(db, 2000, "", "");
    const purse = await makePurse({ price_cents: 4800 });
    const first = await orderFrom(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", card.code]],
          { bag: `${purse}:1` },
        )
      ).redirect!,
    );
    const { cancelUnpaid } = await import("$lib/server/orders");
    await cancelUnpaid(db, first, "stopped");
    expect((await findCard(db, card.code))!.balance_cents).toBe(2000);
    const second = await orderFrom(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", card.code]],
          { bag: `${purse}:1` },
        )
      ).redirect!,
    );
    await markPaid(db, second, "test-2");
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
    const cancelled = await moveOrder(
      db,
      second.number,
      "cancelled",
      "Out of stock",
    );
    expect((await findCard(db, card.code))!.balance_cents).toBe(2000);
    const row = await db
      .prepare(
        "SELECT paid_at, ordered_at, ready_at, refunded_cents, gift_card_cents, kind, status FROM orders WHERE id = ?",
      )
      .bind(cancelled.id)
      .first<Parameters<typeof stepBefore>[0]>();
    expect(stepBefore(row!)).toBeNull();
  });

  it("never lets two checkouts spend the same dollars", async () => {
    const card = await issueCard(db, 1000, "", "");
    expect(await holdCard(db, card.id, 1, 800)).toBe(true);
    expect(await holdCard(db, card.id, 1, 800)).toBe(false);
    expect((await findCard(db, card.code))!.balance_cents).toBe(200);
  });

  it("frees a card held by a checkout left unpaid for half an hour", async () => {
    const card = await issueCard(db, 3000, "", "");
    const purse = await makePurse({ price_cents: 4800 });
    const left = await orderFrom(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", card.code]],
          { bag: `${purse}:1` },
        )
      ).redirect!,
    );
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
    await db
      .prepare(
        "UPDATE orders SET created_at = datetime('now', '-31 minutes') WHERE id = ?",
      )
      .bind(left.id)
      .run();
    const next = await orderFrom(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", card.code]],
          { bag: `${purse}:1` },
        )
      ).redirect!,
    );
    expect(next.gift_card_cents).toBe(3000);
    expect((await findOrderById(db, left.id))!.status).toBe("cancelled");
  });

  it("sends Square the gift card as a discount and sales tax as a line, so the charge is exact", async () => {
    const card = await issueCard(db, 2000, "", "");
    const purse = await makePurse({ price_cents: 4800 });
    const order = await orderFrom(
      (
        await act(
          checkoutActions.default,
          [...shopper, ["gift_code", card.code]],
          { bag: `${purse}:1` },
        )
      ).redirect!,
    );
    const taxed = {
      ...order,
      tax_cents: 408,
      tax_rate: 0.085,
      total_cents: 4800 + 408 - 2000,
    };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json({
          payment_link: { url: "https://square.link/u/x", order_id: "SQ9" },
          related_resources: {
            orders: [{ id: "SQ9", total_money: { amount: 3208 } }],
          },
        }),
      );
    const sq = {
      ...store,
      SQUARE_ACCESS_TOKEN: "t",
      SQUARE_LOCATION_ID: "LOC1",
      SQUARE_WEBHOOK_SIGNATURE_KEY: "k",
      SQUARE_ENVIRONMENT: "sandbox",
    };
    const link = await createPaymentLink(
      sq,
      taxed,
      "https://example.com/order",
    );
    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(sent.order.taxes).toBeUndefined();
    expect(sent.order.line_items.at(-1)).toMatchObject({
      name: "Sales tax (8.5%)",
      base_price_money: { amount: 408 },
    });
    expect(sent.order.discounts).toEqual([
      {
        uid: "gift-card",
        name: "Gift card",
        amount_money: { amount: 2000, currency: "USD" },
        scope: "ORDER",
      },
    ]);
    expect(link.totalCents).toBe(3208);
  });
});

describe("gift cards in the store manager", () => {
  it("lists cards with what they were used on, makes one, and voids one", async () => {
    const made = (
      await act(
        giftAdminActions.make,
        [
          ["amount", "40"],
          ["to_name", "Jo"],
          ["note", "old store card"],
        ],
        { owner: true },
      )
    ).result!;
    const code = String(made.made);
    expect(code).toMatch(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const page = (await (giftAdminLoad as unknown as Act)({
      locals: { db },
      url: new URL(`https://shop.example/admin/gift-cards?q=${code}`),
    })) as {
      cards: { code: string; balance_cents: number; uses: unknown[] }[];
    };
    expect(page.cards).toHaveLength(1);
    expect(page.cards[0]).toMatchObject({
      code,
      balance_cents: 4000,
      uses: [],
    });
    expect(
      (await act(giftAdminActions.make, [["amount", "lots"]], { owner: true }))
        .result?.status,
    ).toBe(422);
    await act(
      giftAdminActions.void,
      [
        ["code", code],
        ["reason", "Duplicate"],
      ],
      { owner: true },
    );
    expect(await findCard(db, code)).toMatchObject({
      status: "void",
      void_reason: "Duplicate",
    });
  });
});
