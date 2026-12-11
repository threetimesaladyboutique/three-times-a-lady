import { ownerOnly } from '$lib/server/owner/sessions';
import { subscribersCsv } from '$lib/server/owner/subscribers';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  ownerOnly(locals);
  return new Response(`﻿${await subscribersCsv(locals.db)}`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="email-list-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' },
  });
};
