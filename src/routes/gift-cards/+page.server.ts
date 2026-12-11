import { error, fail, redirect } from "@sveltejs/kit";
import {
  cancelUnpaid,
  createGiftCardOrder,
  setPaymentLink,
  validateCustomer,
} from "$lib/server/orders";
import { orderUrl, paymentDriver, paymentUrl } from "$lib/server/payments";
import { createPaymentLink, squareLive } from "$lib/server/square";
import { publicOrigin } from "$lib/server/mcp/env";
import {
  findCard,
  giftAmountCents,
  pendingCardFor,
  GIFT_MAX_CENTS,
  GIFT_MIN_CENTS,
  GIFT_PRESETS,
} from "$lib/server/giftCards";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async () => ({
  presets: GIFT_PRESETS,
  min: GIFT_MIN_CENTS,
  max: GIFT_MAX_CENTS,
});

export const actions: Actions = {
  balance: async ({ request, locals }) => {
    const code = String((await request.formData()).get("code") ?? "")
      .trim()
      .slice(0, 40);
    const card = locals.settings.store.gift_cards_on
      ? await findCard(locals.db, code)
      : null;
    if (!card || card.status === "pending")
      return fail(422, {
        balanceFor: code,
        balanceProblem:
          "We couldn’t find that gift card code. Please check it and try again.",
      });
    if (card.status === "void")
      return fail(422, {
        balanceFor: code,
        balanceProblem: "That gift card can’t be used. Please call the store.",
      });
    return { balanceFor: card.code, balance: card.balance_cents };
  },
  buy: async ({ request, locals, platform }) => {
    const s = locals.settings;
    if (!s.store.gift_cards_on)
      error(404, "Gift cards aren’t for sale right now.");
    const form = Object.fromEntries(await request.formData());
    const { customer, errors } = validateCustomer(form);
    const pick = String(form.amount ?? "");
    const amountCents = giftAmountCents(
      pick === "other" ? form.other_amount : pick,
    );
    const toName = String(form.to_name ?? "")
      .trim()
      .slice(0, 80);
    const message = String(form.message ?? "")
      .trim()
      .slice(0, 300);
    const typed = {
      ...customer,
      amount: pick,
      other_amount: String(form.other_amount ?? "").slice(0, 12),
      to_name: toName,
      message,
    };
    const all: Record<string, string> = { ...errors };
    if (amountCents === null)
      all.amount = `Please pick an amount from $${GIFT_MIN_CENTS / 100} to $${GIFT_MAX_CENTS / 100}, in dollars and cents.`;
    if (Object.keys(all).length > 0) return fail(422, { typed, errors: all });
    const env = platform!.env;
    let driver: ReturnType<typeof paymentDriver>;
    try {
      driver = paymentDriver(env);
    } catch (e) {
      console.error(
        "Checkout is not set up",
        e instanceof Error ? e.message : e,
      );
      return fail(503, {
        typed,
        errors: {} as Record<string, string>,
        payProblem:
          "Card checkout is being set up right now. Please call the store, or try again later.",
      });
    }
    let order = await createGiftCardOrder(
      locals.db,
      s,
      amountCents!,
      customer,
      driver,
      driver === "test" || !squareLive(env),
    );
    await pendingCardFor(locals.db, order.id, amountCents!, {
      bought_by: customer.customer_name,
      bought_email: customer.email,
      to_name: toName,
      message,
    });
    if (driver === "square") {
      try {
        const link = await createPaymentLink(
          env,
          order,
          `${publicOrigin(env)}${orderUrl(order)}`,
        );
        if (link.totalCents !== null && link.totalCents !== order.total_cents)
          throw new Error(
            `Square total ${link.totalCents} does not match gift card order ${order.number} total ${order.total_cents}`,
          );
        order = await setPaymentLink(
          locals.db,
          order,
          link.orderId,
          link.url,
          0,
        );
      } catch (e) {
        console.error(
          "Square payment link failed",
          order.number,
          e instanceof Error ? e.message : e,
        );
        await cancelUnpaid(locals.db, order, "Card checkout could not start.");
        return fail(502, {
          typed,
          errors: {} as Record<string, string>,
          payProblem:
            "We couldn’t open the card checkout just now. Please try again in a minute, or call the store.",
        });
      }
    }
    redirect(303, paymentUrl(order)!);
  },
};
