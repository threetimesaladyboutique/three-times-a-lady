import { fail } from '@sveltejs/kit';
import { signUp, SignupProblem } from '$lib/server/owner/subscribers';
import type { Actions } from './$types';

export const actions: Actions = {
  join: async ({ locals, request }) => {
    const form = await request.formData();
    const typed = { email: String(form.get('email') ?? '').slice(0, 254), name: String(form.get('name') ?? '').slice(0, 60) };
    try {
      await signUp(locals.db, { ...typed, source: publicSource(form.get('source')), website: form.get('website') });
      return { joined: true };
    } catch (e) {
      if (e instanceof SignupProblem) return fail(422, { problem: e.message, ...typed });
      throw e;
    }
  },
};

const PUBLIC_SOURCES = ['contact', 'footer', 'home', 'signup-page', 'website'];

function publicSource(raw: FormDataEntryValue | null): string {
  const source = String(raw ?? '').trim().toLowerCase();
  return PUBLIC_SOURCES.includes(source) ? source : 'website';
}
