import { bagCount } from '$lib/server/bag';
import { stylesOnShelf } from '$lib/server/catalog';
import { realPaymentsOn } from '$lib/server/payments';
import { loadSettings } from '$lib/server/settings';
import { inAdmin } from '$lib/adminArea';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, platform, url, route, request }) => {
  const admin = inAdmin(route.id, url.pathname);
  const [samples, styles] = await Promise.all([
    locals.db.prepare("SELECT 1 FROM products WHERE is_sample = 1 AND status = 'live' LIMIT 1").first(),
    admin ? Promise.resolve([]) : stylesOnShelf(locals.db, locals.settings.catalog.show_sold),
  ]);
  return {
    settings: request.method === 'GET' ? locals.settings : await loadSettings(locals.db),
    bagCount: bagCount(locals.bag),
    resizing: platform?.env.IMAGE_RESIZING === 'on',
    testMode: !realPaymentsOn(platform?.env),
    hasSamples: samples !== null,
    admin,
    styles,
  };
};
