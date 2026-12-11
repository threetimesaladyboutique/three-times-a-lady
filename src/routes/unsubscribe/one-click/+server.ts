import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => redirect(303, `/unsubscribe?t=${encodeURIComponent(url.searchParams.get('t') ?? '')}`);
