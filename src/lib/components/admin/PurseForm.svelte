<script lang="ts">
  import { untrack } from 'svelte';
  import { applyAction, enhance } from '$app/forms';
  import { settle } from '$lib/adminForms';
  import type { StyleChoice } from '$lib/server/owner/purses';
  import PhotoPicker from './PhotoPicker.svelte';

  type Values = { name: string; price: string; sale_price: string; description: string; style: string; status: string; sold: boolean; colors: string };
  let { values: given, styles, submit, isNew }: { values: Values; styles: StyleChoice[]; submit: string; isNew: boolean } = $props();
  const fields = $state(untrack(() => ({ ...given })));
  let working = $state(0);
  let saving = $state(false);

  const amount = (text: string) => Number(text.replace(/[$,\s]/g, ''));

  function problemsNow(): string[] {
    const price = amount(fields.price);
    if (!Number.isFinite(price) || price <= 0) return ['Type the price as a number, like 58.'];
    if (fields.sale_price.trim() === '') return [];
    const sale = amount(fields.sale_price);
    if (!Number.isFinite(sale) || sale <= 0) return ['Type the sale price as a number, like 45. Leave it empty for no sale.'];
    return sale >= price ? ['The sale price should be lower than the regular price.'] : [];
  }
</script>

<form
  method="post"
  action={isNew ? undefined : '?/save'}
  enctype="multipart/form-data"
  class="stack"
  use:enhance={async ({ cancel }) => {
    const problems = problemsNow();
    if (problems.length) {
      cancel();
      await applyAction({ type: 'failure', status: 422, data: { fields: { ...fields }, problems } });
      return;
    }
    saving = true;
    return async ({ result, update }) => {
      try {
        await settle(result, update);
      } finally {
        saving = false;
      }
    };
  }}
>
  {#if isNew}
    <PhotoPicker label="Photos" hint="(up to 10; the first is the cover)" bind:working />
  {/if}
  <div class="field">
    <label for="name">Name</label>
    <input id="name" name="name" bind:value={fields.name} required minlength="2" maxlength="120" autocapitalize="words" aria-describedby={isNew ? 'name-hint' : undefined} />
    {#if isNew}<span class="hint" id="name-hint">Like: Camel Pebbled Leather Tote</span>{/if}
  </div>
  <div class="two">
    <div class="field">
      <label for="price">Price</label>
      <input id="price" name="price" bind:value={fields.price} required inputmode="decimal" autocomplete="off" aria-describedby="price-hint" />
      <span class="hint" id="price-hint">Just the number, like 58</span>
    </div>
    <div class="field">
      <label for="sale_price">Sale price</label>
      <input id="sale_price" name="sale_price" bind:value={fields.sale_price} inputmode="decimal" autocomplete="off" aria-describedby="sale-hint" />
      <span class="hint" id="sale-hint">Leave empty for no sale</span>
    </div>
  </div>
  <div class="field">
    <label for="style">Style</label>
    <select id="style" name="style" bind:value={fields.style}>
      <option value="">No style</option>
      {#each styles as st (st.slug)}<option value={st.slug}>{st.name}</option>{/each}
    </select>
  </div>
  <div class="field">
    <label for="colors">Colors</label>
    <textarea id="colors" name="colors" rows="3" maxlength="700" bind:value={fields.colors} aria-describedby="colors-hint"></textarea>
    <span class="hint" id="colors-hint">One color per line, like Black, Tan, Pink. Shoppers pick one from a list. Leave empty if it comes in one color.</span>
  </div>
  <div class="field">
    <label for="description">Description</label>
    <textarea id="description" name="description" rows="5" maxlength="4000" bind:value={fields.description}></textarea>
  </div>
  <div class="field">
    <label for="status">Show on the site?</label>
    <select id="status" name="status" bind:value={fields.status}>
      <option value="live">Yes, show it</option>
      <option value="draft">Not yet (draft)</option>
      <option value="hidden">No, hide it</option>
    </select>
  </div>
  {#if !isNew}
    <label class="check"><input type="checkbox" name="sold" bind:checked={fields.sold} /> Sold (shoppers can’t order it)</label>
  {/if}
  <div class="savebar">
    <button class="btn btn-hot" type="submit" disabled={working > 0 || saving}>{working > 0 ? 'Getting photos ready…' : saving ? 'Saving…' : submit}</button>
  </div>
</form>
