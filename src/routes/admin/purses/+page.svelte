<script lang="ts">
  import Sortable from 'sortablejs';
  import { applyAction, deserialize, enhance } from '$app/forms';
  import { DID_NOT_SEND, keep, settle } from '$lib/adminForms';
  import { invalidateAll } from '$app/navigation';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { dollarsText, moneyShort } from '$lib/money';
  import { photoSrc } from '$lib/photos';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const tabs = [
    ['all', 'All'],
    ['live', 'On the site'],
    ['draft', 'Drafts'],
    ['hidden', 'Hidden'],
    ['sold', 'Sold'],
  ] as const;
  const here = $derived(`/admin/purses?show=${data.show}${data.search ? `&q=${encodeURIComponent(data.search)}` : ''}`);
  const STATUS_WORD: Record<string, string> = { draft: 'Draft', hidden: 'Hidden' };
  let selecting = $state(false);
  let selected = $state<number[]>([]);
  let moving = $state<number[]>([]);
  let list = $state<HTMLUListElement>();
  let pricing = $state<number | null>(null);
  let sorting = $state(false);
  type Sent = Parameters<ReturnType<typeof keep>>[0];
  const done = (after: () => void) => () => async ({ result, update }: Sent) => {
    if (result.type === 'success') after();
    await settle(result, update);
  };
  const movingNames = $derived(moving.length === 1 ? (data.purses.find((p) => p.id === moving[0])?.name ?? '1 purse') : `${moving.length} purses`);
  const placed = () => async ({ result, update }: Sent) => {
    if (result.type !== 'error') {
      moving = [];
      selected = [];
      selecting = false;
    }
    await settle(result, update);
  };
  const toggle = (id: number) => (selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  async function place(ids: number[], where: string) {
    const body = new FormData();
    for (const id of ids) body.append('id', String(id));
    body.append('where', where);
    try {
      const res = await fetch('?/place', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
      if (res.redirected) return location.assign(res.url);
      const result = deserialize(await res.text());
      if (result.type === 'success') {
        selected = [];
        selecting = false;
      }
      await applyAction(result);
    } catch {
      await applyAction({ type: 'failure', status: 503, data: { problem: DID_NOT_SEND } });
    }
    await invalidateAll();
  }

  function dropped(oldIndex: number, newIndex: number) {
    const ids = data.purses.map((p) => p.id);
    const dragged = ids[oldIndex];
    const group = selecting && selected.includes(dragged) ? ids.filter((id) => selected.includes(id)) : [dragged];
    const others = ids.filter((id) => id !== dragged);
    const free = (id: number | undefined) => id !== undefined && !group.includes(id);
    let before = newIndex - 1;
    while (before >= 0 && !free(others[before])) before--;
    if (before >= 0) return place(group, `after:${others[before]}`);
    let after = newIndex;
    while (after < others.length && !free(others[after])) after++;
    if (after < others.length) return place(group, `before:${others[after]}`);
    return place(group, 'first');
  }

  $effect(() => {
    if (!list) return;
    const sortable = Sortable.create(list, {
      handle: '.grip',
      animation: 150,
      forceFallback: true,
      fallbackTolerance: 3,
      scroll: true,
      scrollSensitivity: 90,
      scrollSpeed: 14,
      ghostClass: 'drag-ghost',
      chosenClass: 'drag-chosen',
      onEnd(evt) {
        const { item, from, oldIndex, newIndex } = evt;
        if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return;
        from.removeChild(item);
        from.insertBefore(item, from.children[oldIndex] ?? null);
        dropped(oldIndex, newIndex);
      },
    });
    return () => sortable.destroy();
  });
</script>

<div class="headrow">
  <h1>Purses</h1>
  <a class="btn btn-hot addbtn" href="/admin/purses/new">+ Add a purse</a>
</div>
<nav class="tabs" aria-label="Which purses">
  {#each tabs as [key, name]}<a href="/admin/purses?show={key}" aria-current={data.show === key ? 'true' : 'false'}>{name}</a>{/each}
</nav>
<form method="get" class="findbar">
  <input type="hidden" name="show" value={data.show} />
  <label for="q" class="visually-hidden">Find a purse</label>
  <input id="q" name="q" type="search" value={data.search} placeholder="Name of the purse" enterkeyhint="search" autocomplete="off" />
  <button class="sbtn" type="submit">Find</button>
  {#if data.search}<a class="sbtn" href="/admin/purses?show={data.show}">Show all</a>{/if}
</form>
{#if data.samples > 0}
  <form
    method="post"
    action="?/clearSamples"
    class="notice"
    onsubmit={(e) => {
      if (!confirm('Remove all the sample purses? Your own purses stay. This can’t be undone.')) e.preventDefault();
    }}
  >
    <span>{data.samples} sample {data.samples === 1 ? 'purse is' : 'purses are'} still on the site.</span>
    <button class="sbtn" type="submit">Remove the samples</button>
  </form>
{/if}

{#snippet thumb(p: (typeof data.purses)[number])}
  {#if p.photos[0]}<img class="thumb" src={photoSrc(p.photos[0].key, 'thumb', false)} alt="" loading="lazy" />{:else}<span class="thumb nophoto">No photo</span>{/if}
{/snippet}

{#snippet facts(p: (typeof data.purses)[number])}
  <div class="pills">
    {#if p.status === 'live'}<span class="pill live">On the site</span>{:else}<span class="pill">{STATUS_WORD[p.status] ?? p.status}</span>{/if}{#if p.sold_out}<span class="pill sold">Sold</span>{/if}{#if p.is_sample}<span class="pill">Sample</span>{/if}
  </div>
  <div class="meta">
    {#if p.sale_price_cents}<s>{moneyShort(p.price_cents)}</s> {moneyShort(p.sale_price_cents)}{:else}{moneyShort(p.price_cents)}{/if}{#if p.category_name}{' · '}{p.category_name}{/if} · {p.photos.length}
    {p.photos.length === 1 ? 'photo' : 'photos'}
  </div>
{/snippet}

{#if data.purses.length === 0}
  {#if data.search}
    <p class="help">No purses match “{data.search}”. <a href="/admin/purses?show={data.show}">Show all purses</a></p>
  {:else}
    <p class="help">{data.show === 'all' ? 'No purses yet. Tap “Add a purse” to add your first one.' : 'No purses here.'}</p>
  {/if}
{:else}
  {#if moving.length}
    <div class="moving" role="status">
      <p>Moving <b>{movingNames}</b>. Tap “Put after this” on the purse {moving.length === 1 ? 'it' : 'they'} should follow.</p>
      <form method="post" action="?/place" use:enhance={placed}>
        {#each moving as id (id)}<input type="hidden" name="id" value={id} />{/each}
        <button class="sbtn hot" name="where" value="first" type="submit">Put first</button>
        <button class="sbtn" name="where" value="last" type="submit">Put last</button>
        <button class="sbtn" type="button" onclick={() => (moving = [])}>Cancel</button>
      </form>
    </div>
  {:else}
    <div class="listtools">
      <button class="sbtn" type="button" aria-pressed={selecting} onclick={() => ((selecting = !selecting), (selected = []), (sorting = false))}>{selecting ? 'Done selecting' : 'Select'}</button>
      {#if !selecting}<button class="sbtn" type="button" aria-expanded={sorting} onclick={() => (sorting = !sorting)}>Sort…</button>{/if}
    </div>
    {#if sorting}
      <form class="sorts" method="post" action="?/sort" use:enhance={done(() => (sorting = false))}>
        <p class="help">This changes the order on your site. You can undo it.</p>
        {#each data.sorts as [by, label] (by)}<button class="sbtn" name="by" value={by} type="submit">{label}</button>{/each}
      </form>
    {/if}
    <p class="help">
      {#if selecting}
        Tap the purses you want, then pick what to do at the bottom.
      {:else}
        The top purse shows first on your site. Drag ⠿ or tap “Move…” to change the order.
      {/if}
    </p>
  {/if}
  <ul class="rows purses" class:selecting class:placing={moving.length > 0} bind:this={list}>
    {#each data.purses as p, i (p.id)}
      <li class:ticked={selected.includes(p.id)} class:lifted={moving.includes(p.id)}>
        <button class="grip" type="button" tabindex="-1" aria-label="Drag to move {p.name}">⠿</button>
        {#if selecting && !moving.length}
          <label class="pickrow">
            <input type="checkbox" checked={selected.includes(p.id)} onchange={() => toggle(p.id)} />
            {@render thumb(p)}
            <span class="grow"><span class="title">{p.name}</span>{@render facts(p)}</span>
          </label>
        {:else}
          <a class="thumblink" href="/admin/purses/{p.id}" tabindex="-1" aria-hidden="true">{@render thumb(p)}</a>
          <div class="grow">
            <a class="title" href="/admin/purses/{p.id}">{p.name}</a>
            {@render facts(p)}
            {#if moving.length}
              {#if !moving.includes(p.id)}
                <form class="putafter" method="post" action="?/place" use:enhance={placed}>
                  {#each moving as id (id)}<input type="hidden" name="id" value={id} />{/each}
                  <button class="sbtn hot" name="where" value="after:{p.id}" type="submit">Put after this</button>
                </form>
              {/if}
            {:else}
              <div class="acts">
                <button class="sbtn" type="button" onclick={() => (moving = [p.id])}>Move…</button>
                <form method="post" action="?/quick" use:enhance={keep}>
                  <input type="hidden" name="id" value={p.id} />
                  {#if p.sold_out}
                    <button class="sbtn" name="what" value="unsold" type="submit">For sale again</button>
                  {:else}
                    <button class="sbtn" name="what" value="sold" type="submit">Mark sold</button>
                  {/if}
                  {#if p.status === 'live'}
                    <button class="sbtn" name="what" value="hide" type="submit">Hide</button>
                  {:else}
                    <button class="sbtn hot" name="what" value="show" type="submit">Show on site</button>
                  {/if}
                </form>
                <button class="sbtn" type="button" aria-expanded={pricing === p.id} onclick={() => (pricing = pricing === p.id ? null : p.id)}>Price</button>
              </div>
              {#if pricing === p.id}
                <form class="quickprice" method="post" action="?/quick" use:enhance={done(() => (pricing = null))}>
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="what" value="price" />
                  <label>Price <input name="price" inputmode="decimal" autocomplete="off" value={dollarsText(p.price_cents)} required /></label>
                  <label>Sale price <input name="sale_price" inputmode="decimal" autocomplete="off" value={dollarsText(p.sale_price_cents)} /></label>
                  <button class="sbtn hot" type="submit">Save</button>
                </form>
              {/if}
            {/if}
          </div>
          {#if !moving.length}
            <form method="post" action="?/move" class="mover" use:enhance={keep}>
              <input type="hidden" name="id" value={p.id} />
              <button class="arrow" name="to" value={data.purses[i - 1]?.id ?? ''} type="submit" disabled={i === 0} aria-label="Move {p.name} up">▲</button>
              <button class="arrow" name="to" value={data.purses[i + 1]?.id ?? ''} type="submit" disabled={i === data.purses.length - 1} aria-label="Move {p.name} down">▼</button>
            </form>
          {/if}
        {/if}
      </li>
    {/each}
  </ul>
{/if}

{#if selecting && selected.length && !moving.length}
  <div class="bulkbar" role="region" aria-label="Selected purses">
    <b>{selected.length} selected</b>
    <button class="sbtn hot" type="button" onclick={() => (moving = [...selected])}>Move…</button>
    <form method="post" action="?/bulk" use:enhance={placed}>
      {#each selected as id (id)}<input type="hidden" name="id" value={id} />{/each}
      <button class="sbtn" name="what" value="sold" type="submit">Mark sold</button>
      <button class="sbtn" name="what" value="hide" type="submit">Hide</button>
      <button class="sbtn" name="what" value="show" type="submit">Show on site</button>
    </form>
    <button class="sbtn" type="button" onclick={() => (selected = [])}>Unselect all</button>
  </div>
{/if}

<Toast result={form} back={here} />
