import { fail } from "@sveltejs/kit";
import { ownerOnly } from "$lib/server/owner/sessions";
import {
  cardUses,
  GiftCardProblem,
  issueCard,
  listCards,
  voidCard,
} from "$lib/server/giftCards";
import { money } from "$lib/money";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url }) => {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  const cards = await listCards(locals.db, q, 200);
  const uses = await cardUses(
    locals.db,
    cards.map((c) => c.id),
  );
  return { q, cards: cards.map((c) => ({ ...c, uses: uses.get(c.id) ?? [] })) };
};

export const actions: Actions = {
  make: async ({ locals, request }) => {
    ownerOnly(locals);
    const f = await request.formData();
    const raw = String(f.get("amount") ?? "").replace(/[$,\s]/g, "");
    const cents = /^\d+(\.\d{1,2})?$/.test(raw)
      ? Math.round(Number(raw) * 100)
      : NaN;
    try {
      if (!Number.isFinite(cents))
        throw new GiftCardProblem(
          "Type the amount in dollars, like 50 or 25.50.",
        );
      const card = await issueCard(
        locals.db,
        cents,
        String(f.get("to_name") ?? ""),
        String(f.get("note") ?? ""),
      );
      return {
        done: `Made gift card ${card.code} for ${money(card.amount_cents)}.`,
        made: card.code,
      };
    } catch (e) {
      if (e instanceof GiftCardProblem)
        return fail(422, { problem: e.message });
      throw e;
    }
  },
  void: async ({ locals, request }) => {
    ownerOnly(locals);
    const f = await request.formData();
    try {
      const card = await voidCard(
        locals.db,
        String(f.get("code") ?? ""),
        String(f.get("reason") ?? ""),
      );
      return { done: `Voided ${card.code}. It can’t be used anymore.` };
    } catch (e) {
      if (e instanceof GiftCardProblem)
        return fail(404, { problem: e.message });
      throw e;
    }
  },
};
