import { fail } from '@sveltejs/kit';
import { tracked, undoFromForm } from '$lib/server/admin/tracked';
import { quickChanges } from '$lib/server/admin/purseForm';
import { changeMany, changePurse, clearSamples, listPurses, movePurse, OwnerProblem, planMove, planPlace, planSort, purse, purseNames, purseOrder, SORTS, type Place, type PurseFilter, type SortBy } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import type { Actions, PageServerLoad } from './$types';

const FILTERS: PurseFilter[] = ['all', 'live', 'draft', 'hidden', 'sold', 'samples'];

export const load: PageServerLoad = async ({ locals, url }) => {
  const asked = url.searchParams.get('show') as PurseFilter;
  const show = FILTERS.includes(asked) ? asked : 'all';
  const search = (url.searchParams.get('q') ?? '').slice(0, 80);
  const samples = await locals.db.prepare('SELECT COUNT(*) AS n FROM products WHERE is_sample = 1').first<{ n: number }>();
  return { show, search, purses: await listPurses(locals.db, show, search, 200), samples: samples?.n ?? 0, sorts: Object.entries(SORTS) };
};

function anId(raw: FormDataEntryValue | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function idsFrom(form: FormData): number[] {
  return [...new Set(form.getAll('id').map(anId).filter((id): id is number => id !== null))];
}

function placeFrom(raw: string): Place | null {
  if (raw === 'first' || raw === 'last') return raw;
  const m = /^(after|before):(\d+)$/.exec(raw);
  if (!m) return null;
  return m[1] === 'after' ? { after: Number(m[2]) } : { before: Number(m[2]) };
}

export const actions: Actions = {
  clearSamples: async ({ locals }) => {
    ownerOnly(locals);
    const n = await clearSamples(locals.db);
    return { done: n === 1 ? 'Removed 1 sample purse.' : `Removed ${n} sample purses.` };
  },
  move: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const id = anId(form.get('id'));
    const to = form.get('to') === 'top' ? 'top' : anId(form.get('to'));
    if (id === null || to === null) return fail(422, { problem: 'Pick a purse to move.' });
    try {
      const plan = planMove(await purseOrder(locals.db), id, to);
      const name = (await purse(locals.db, id)).name;
      const { change_id } = await tracked(
        locals.db,
        { purses: [...plan.keys()] },
        () => movePurse(locals.db, plan),
        () => (to === 'top' ? `Moved "${name}" to the front` : `Moved "${name}"`),
      );
      return { done: to === 'top' ? `${name} shows first now.` : `Moved ${name}.`, change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(409, { problem: e.message });
      throw e;
    }
  },
  place: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const ids = idsFrom(form);
    const where = placeFrom(String(form.get('where') ?? ''));
    if (ids.length === 0 || where === null) return fail(422, { problem: 'Pick where the purses should go.' });
    try {
      const plan = planPlace(await purseOrder(locals.db), ids, where);
      const names = [...(await purseNames(locals.db, ids)).values()];
      const who = names.length === 1 ? `"${names[0]}"` : `${names.length} purses`;
      const said = typeof where === 'string' ? (where === 'first' ? 'to the front' : 'to the end') : `${'after' in where ? 'after' : 'before'} "${(await purse(locals.db, 'after' in where ? where.after : where.before)).name}"`;
      const { change_id } = await tracked(locals.db, { purses: [...plan.keys()] }, () => movePurse(locals.db, plan), () => `Moved ${who} ${said}`);
      return { done: plan.size === 0 ? 'Already there.' : `Moved ${who} ${said}.`, change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(409, { problem: e.message });
      throw e;
    }
  },
  sort: async ({ locals, request }) => {
    ownerOnly(locals);
    const by = String((await request.formData()).get('by') ?? '');
    if (!Object.hasOwn(SORTS, by)) return fail(422, { problem: 'Pick how to sort.' });
    const plan = await planSort(locals.db, by as SortBy);
    const { change_id } = await tracked(locals.db, { purses: [...plan.keys()] }, () => movePurse(locals.db, plan), () => `Sorted the purses: ${SORTS[by as SortBy]}`);
    return { done: plan.size === 0 ? 'Already in that order.' : `Sorted: ${SORTS[by as SortBy]}.`, change_id };
  },
  bulk: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const ids = idsFrom(form);
    if (ids.length === 0) return fail(422, { problem: 'Tick at least one purse.' });
    try {
      const { changes, said } = quickChanges(form);
      const { sold, status, ...others } = changes;
      if (Object.keys(others).length > 0) return fail(422, { problem: 'Change prices one purse at a time.' });
      const { result: names, change_id } = await tracked(locals.db, { purses: ids }, () => changeMany(locals.db, ids, { sold, status }), (n) => `${n.length} purses ${said}`);
      return { done: `${names.length} ${names.length === 1 ? 'purse' : 'purses'} ${said}.`, change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problem: e.message });
      throw e;
    }
  },
  quick: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const id = anId(form.get('id'));
    if (id === null) return fail(422, { problem: 'Pick a purse.' });
    try {
      const { changes, said } = quickChanges(form);
      const { result, change_id } = await tracked(
        locals.db,
        { purses: [id] },
        () => changePurse(locals.db, id, changes),
        (p) => `Changed purse "${p.name}" (${Object.keys(changes).join(', ')})`,
      );
      return { done: `${result.name}: ${said}.`, change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problem: e.message });
      throw e;
    }
  },
  undo: async ({ locals, request }) => {
    ownerOnly(locals);
    return undoFromForm(locals.db, await request.formData());
  },
};
