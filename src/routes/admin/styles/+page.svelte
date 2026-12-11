<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let adds = $state(0);
  let typed = $state<Record<number, string>>({});
  const changed = (s: { id: number; name: string }) => typed[s.id] !== undefined && typed[s.id].trim() !== s.name;
</script>

<div class="headrow">
  <h1>Styles</h1>
</div>
<p class="help narrow">Styles are the groups shoppers tap to narrow down your purses, like Totes or Clutches. A style shows on your site once a purse that’s on the site uses it.</p>

<section class="apanel narrow">
  <h2>Add a style</h2>
  {#key adds}
    <form
      class="stylerow"
      method="post"
      action="?/add"
      use:enhance={() =>
        async ({ result, update }) => {
          await keep()({ result, update });
          if (result.type === 'success') adds++;
        }}
    >
      <label class="grow" for="new-style">
        <span class="visually-hidden">New style name</span>
        <input id="new-style" name="name" placeholder="Like: Wallets" required minlength="2" maxlength="40" autocapitalize="words" autocomplete="off" disabled={data.styles.length >= data.max} />
      </label>
      <button class="sbtn hot" type="submit" disabled={data.styles.length >= data.max}>Add style</button>
    </form>
  {/key}
</section>

<section class="apanel narrow">
  <h2>Your styles</h2>
  <p class="help">The top style shows first on your site. To change a name, type over it, then press Save or Enter.</p>
  <ul class="stylelist">
    {#each data.styles as s, i (`${s.id}|${s.name}`)}
      <li>
        <form class="stylerow grow" method="post" action="?/rename" use:enhance={keep}>
          <input type="hidden" name="id" value={s.id} />
          <label class="grow" for="style-{s.id}">
            <span class="visually-hidden">Name of the style {s.name}</span>
            <input id="style-{s.id}" name="name" value={s.name} oninput={(e) => (typed[s.id] = e.currentTarget.value)} required minlength="2" maxlength="40" autocapitalize="words" autocomplete="off" />
          </label>
          <span class="used">{s.purses === 1 ? '1 purse' : `${s.purses} purses`}</span>
          {#if changed(s)}<button class="sbtn hot" type="submit">Save</button>{/if}
        </form>
        <form class="mover" method="post" action="?/move" use:enhance={keep}>
          <input type="hidden" name="id" value={s.id} />
          <button class="arrow" name="to" value="up" type="submit" disabled={i === 0} aria-label="Move {s.name} up">▲</button>
          <button class="arrow" name="to" value="down" type="submit" disabled={i === data.styles.length - 1} aria-label="Move {s.name} down">▼</button>
        </form>
        <form
          method="post"
          action="?/remove"
          use:enhance={({ cancel }) => {
            const purses = s.purses ? ` ${s.purses === 1 ? 'The 1 purse' : `The ${s.purses} purses`} in it will stay on your site with no style.` : '';
            if (!confirm(`Remove the style ${s.name}?${purses}`)) cancel();
            return keep();
          }}
        >
          <input type="hidden" name="id" value={s.id} />
          <button class="sbtn warn" type="submit" disabled={data.styles.length <= 1}>Remove</button>
        </form>
      </li>
    {/each}
  </ul>
  <p class="help">To put a purse in a style, open the purse under <a href="/admin/purses">Purses</a> and pick its style.</p>
</section>

<Toast result={form} back="/admin/styles" />
