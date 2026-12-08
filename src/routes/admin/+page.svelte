<script lang="ts">
  import { photoSrc } from '$lib/photos';
  import { trackingInfo } from '$lib/tracking';
  import { onDestroy, untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { playDing } from '$lib/ding';
  import { knownNumbers, newPaidOrders } from '$lib/newOrders';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { shortDay } from '$lib/dates';
  import { money } from '$lib/money';
  import { nextStatuses, type OrderStatus } from '$lib/orderStatus';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const tabs = [
    ['open', 'To do'],
    ['pending_payment', 'Not paid'],
    ['picked_up', 'Picked up'],
    ['cancelled', 'Cancelled'],
    ['all', 'All'],
  ] as const;
  const label: Record<OrderStatus, string> = {
    pending_payment: 'Not paid',
    paid: 'Paid, order it',
    ordered: 'Ordered',
    ready: 'Ready',
    picked_up: 'Picked up',
    cancelled: 'Cancelled',
  };
  const button: Partial<Record<OrderStatus, string>> = { ordered: 'I ordered it', ready: 'It’s here, ready', picked_up: 'Picked up' };
  const shipLabel: Partial<Record<OrderStatus, string>> = { paid: 'Paid, order it to ship', ordered: 'Ordered, shipping', ready: 'Here, ship it', picked_up: 'Shipped' };
  const shipButton: Partial<Record<OrderStatus, string>> = { ordered: 'I ordered it (shipping to them)', ready: 'It’s here, ship it', picked_up: 'It shipped' };
  const steps = (o: { ship: boolean; status: OrderStatus }) => nextStatuses(o.status).filter((s) => s !== 'cancelled' && !(o.ship && s === 'ready'));
  async function copyAddress(o: { customer_name: string; ship_address: string }) {
    await navigator.clipboard?.writeText(`${o.customer_name}\n${o.ship_address}`);
  }
  const here = $derived(`/admin?show=${data.show}`);

  let audio: AudioContext | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seen = new Set<string>();
  let dingOn = $state(false);
  let soundBlocked = $state(false);
  let arrived = $state<string[]>([]);

  async function ding() {
    if (audio) soundBlocked = !(await playDing(audio));
  }

  let round = 0;

  function poll(mine: number) {
    timer = setTimeout(async () => {
      try {
        await invalidateAll();
      } finally {
        if (dingOn && mine === round) poll(mine);
      }
    }, 30000);
  }

  function onVisible() {
    if (document.visibilityState === 'visible' && audio && audio.state !== 'running') audio.resume().then(() => (soundBlocked = audio?.state !== 'running'), () => (soundBlocked = true));
  }

  async function startDing() {
    audio ??= new AudioContext();
    seen = knownNumbers(data.dingOrders);
    dingOn = true;
    document.addEventListener('visibilitychange', onVisible);
    poll(++round);
    await ding();
  }

  function stopDing() {
    if (timer) clearTimeout(timer);
    timer = null;
    round++;
    dingOn = false;
    arrived = [];
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  }

  $effect(() => {
    if (!dingOn) return;
    const orders = data.dingOrders;
    const fresh = newPaidOrders(seen, orders);
    for (const n of knownNumbers(orders)) seen.add(n);
    if (fresh.length === 0) return;
    untrack(() => (arrived = [...arrived, ...fresh]));
    ding();
  });

  onDestroy(() => {
    stopDing();
    audio?.close();
  });
</script>

<h1>Orders</h1>
<nav class="tabs" aria-label="Which orders">
  {#each tabs as [key, name]}<a href="/admin?show={key}" aria-current={data.show === key ? 'true' : 'false'}>{name}</a>{/each}
</nav>
{#if data.show === 'open' || dingOn}
  <div class="ding" role="status">
    {#if dingOn}
      <p><b>Ding is on.</b> Keep this page open and your sound up. It checks for new orders every 30 seconds.</p>
      {#if soundBlocked}<p class="new">Sound is paused. <button class="sbtn" type="button" onclick={ding}>Tap to turn the sound back on</button></p>{/if}
      {#if arrived.length}<p class="new">New order{arrived.length > 1 ? 's' : ''}: {arrived.join(', ')}</p>{/if}
      <button class="sbtn" type="button" onclick={stopDing}>Turn off the ding</button>
    {:else}
      <button class="sbtn hot" type="button" onclick={startDing}>Ding me when an order comes in</button>
    {/if}
  </div>
{/if}
{#if data.mailOff}<p class="help" role="note">Order emails aren’t turned on yet. Your orders still show here.</p>{/if}

{#snippet row(o: (typeof data.orders)[number])}
  {@const pic = o.items.find((item) => item.photo_key)?.photo_key}
  <li>
    {#if pic}<img class="thumb" src={photoSrc(pic, 'thumb', false)} alt="" loading="lazy" />{:else}<span class="thumb nophoto">No photo</span>{/if}
    <div class="grow">
      <div class="namerow">
        <span class="title">{o.number}</span><span class="pill {o.status}">{(o.ship && shipLabel[o.status]) || label[o.status]}</span>{#if o.ship}<span class="pill">Ship</span>{/if}{#if o.is_test}<span class="pill">Test</span>{/if}{#if o.refunded_cents > 0}<span class="pill">Refunded {money(o.refunded_cents)}</span>{/if}
      </div>
      <div class="meta">
        {#each o.items as item, i}{i ? ', ' : ''}{item.name}{item.quantity > 1 ? ` × ${item.quantity}` : ''}{/each} · <b>{money(o.total_cents)}</b> · {data.waiting[o.number] ?? shortDay(o.created_at)}
      </div>
      <div class="meta">{o.customer_name}</div>
      {#if o.ship}
        <div class="meta shipto" style="white-space:pre-line"><b>Ship to:</b>{'\n'}{o.customer_name}{'\n'}{o.ship_address}{o.shipping_cents > 0 ? `\nShipping paid: ${money(o.shipping_cents)}` : '\nFree shipping'}</div>
        <button class="sbtn" type="button" onclick={() => copyAddress(o)}>Copy ship-to address</button>
        {@const track = trackingInfo(o.tracking)}
        {#if track}<div class="meta"><b>Tracking:</b> <a href={track.url} target="_blank" rel="noopener">{track.carrier ? `${track.carrier} ` : ''}{track.number}</a></div>{/if}
        {#if o.status === 'picked_up' || track}
          <form class="shipform" method="post" action="?/tracking" use:enhance={keep}>
            <input type="hidden" name="number" value={o.number} />
            <input class="trackin" name="tracking" value={o.tracking} placeholder="Paste tracking number" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Tracking number for {o.number}" />
            <button class="sbtn" type="submit">{track ? 'Save tracking' : 'Add tracking'}</button>
          </form>
        {/if}
      {/if}
      {#if o.customer_note}<div class="meta">Note: {o.customer_note}</div>{/if}
      {#if o.cancel_reason}<div class="meta">{o.cancel_reason === 'Cancelled by the store.' ? 'Cancelled by you.' : `Cancelled: ${o.cancel_reason}`}</div>{/if}
      <div class="acts">
        {#each steps(o) as to, i (to)}
          <form method="post" action="?/move" use:enhance={keep} class:shipform={o.ship && to === 'picked_up'}>
            <input type="hidden" name="number" value={o.number} /><input type="hidden" name="to" value={to} />
            {#if o.ship && to === 'picked_up'}<input class="trackin" name="tracking" placeholder="Paste tracking number (optional)" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Tracking number for {o.number}" />{/if}
            <button class="sbtn" class:hot={i === 0} type="submit">{(o.ship && shipButton[to]) || button[to]}</button>
          </form>
        {/each}
        <a class="sbtn" href="tel:{o.phone.replace(/[^\d+]/g, '')}">Call {o.phone}</a>
        <a class="sbtn" href="mailto:{o.email}">Email</a>
        {#if nextStatuses(o.status).includes('cancelled')}
          <form
            method="post"
            action="?/move"
            use:enhance={({ cancel }) => {
              if (!confirm(`Cancel ${o.number}? This does not give the money back. If the customer paid, refund them in Square too.`)) cancel();
              return keep();
            }}
          >
            <input type="hidden" name="number" value={o.number} /><input type="hidden" name="to" value="cancelled" />
            <button class="sbtn warn" type="submit">Cancel order</button>
          </form>
        {/if}
      </div>
    </div>
  </li>
{/snippet}

{#if data.orders.length === 0}
  <p class="empty">{data.show === 'open' ? 'Nothing to do right now.' : 'No orders here.'}</p>
{:else if data.today}
  <p class="today" role="status"><b>Today:</b> {data.today.summary}</p>
  {#each data.today.steps as step (step.status)}
    {@const list = step.numbers.map((n) => data.orders.find((o) => o.number === n)!)}
    {#if list.length}
      <h2 class="todo-head">{step.heading} <span class="count">{list.length}</span></h2>
      <ul class="rows">
        {#each list as o (o.number)}{@render row(o)}{/each}
      </ul>
    {/if}
  {/each}
{:else}
  <ul class="rows">
    {#each data.orders as o (o.number)}{@render row(o)}{/each}
  </ul>
{/if}

<details class="muse">
  <summary>Let Muse make changes for you</summary>
  <p>Muse can add purses, change prices, hours, your banner, your story and your photos. Changes show on your site right away.</p>
  <ol>
    <li>In Muse, add a connector and paste this link: <code>{data.muse.url}</code></li>
    <li>Muse opens your store's sign-in. Type your store password and tap <b>Allow</b>.</li>
    <li>Ask in your own words. Muse knows how to do all of these:</li>
  </ol>
  <ul>
    {#each data.muse.examples as e}<li>“{e}”</li>{/each}
  </ul>
  <p class="meta">Using an AI helper built into your browser? It can do the same things on these pages while you're signed in.</p>
</details>

<Toast result={form} back={here} />
