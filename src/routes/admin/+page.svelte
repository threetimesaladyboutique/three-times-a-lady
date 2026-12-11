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
  import { prettyPhone } from '$lib/phone';
  import { nextStatuses, type OrderStatus } from '$lib/orderStatus';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const tabs = [
    ['open', 'To do'],
    ['pending_payment', 'Not paid'],
    ['picked_up', 'Done'],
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
  let copied = $state('');
  let cancelling = $state('');
  async function copyAddress(o: { number: string; customer_name: string; ship_address: string }) {
    await navigator.clipboard?.writeText(`${o.customer_name}\n${o.ship_address}`);
    copied = o.number;
    setTimeout(() => copied === o.number && (copied = ''), 2000);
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
{#if data.mailOff && data.show === 'open'}<p class="help" role="note">Order emails aren’t turned on yet. Your orders still show here. <a href="/admin/store#emails">Turn them on</a></p>{/if}

{#snippet row(o: (typeof data.orders)[number])}
  {@const pic = o.items.find((item) => item.photo_key)?.photo_key}
  {@const track = o.ship ? trackingInfo(o.tracking) : null}
  {@const gift = o.kind === 'gift_card'}
  {@const giftCode = data.giftCodes[o.number]}
  {@const paidFees = [o.ship && o.shipping_cents > 0 ? `shipping ${money(o.shipping_cents)}` : '', o.tax_cents > 0 ? `sales tax ${money(o.tax_cents)}` : ''].filter(Boolean)}
  {@const fees = [paidFees.length ? `includes ${paidFees.join(', ')}` : '', o.ship && o.shipping_cents === 0 ? 'free shipping' : ''].filter(Boolean)}
  {@const neverPaid = o.status === 'cancelled' && !o.paid_at && o.cancel_reason !== 'Cancelled by the store.'}
  <li class="order" id="order-{o.number}">
    <div class="ohead">
      {#if pic}<img class="thumb" src={photoSrc(pic, 'thumb', false)} alt="" loading="lazy" />{:else if gift}<span class="thumb gifttile" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-3.5-6-3.5-5-1 .6 1.4 3 1 5 1zM12 8c1.5-3.5 6-3.5 5-1-.6 1.4-3 1-5 1z" /></svg></span>{:else}<span class="thumb nophoto">No photo</span>{/if}
      <div class="grow">
        <div class="namerow">
          <span class="title">{o.number}</span>{#if neverPaid}<span class="pill neverpaid">Never paid</span>{:else}<span class="pill {o.status}" class:sent={gift && o.status === 'picked_up'}>{gift && o.status === 'picked_up' ? 'Gift card sent' : (o.ship && shipLabel[o.status]) || label[o.status]}</span>{/if}{#if o.is_test}<span class="pill">Test</span>{/if}{#if o.refunded_cents > 0}<span class="pill">Refunded {money(o.refunded_cents)}</span>{/if}
          <span class="when">{data.waiting[o.number] ?? shortDay(o.created_at)}</span>
        </div>
        <div class="oitems">{#each o.items as item, i}{i ? ', ' : ''}{item.name}{item.quantity > 1 ? ` × ${item.quantity}` : ''}{/each}</div>
        {#if gift && (giftCode || data.giftFor[o.number])}<div class="ogift">{#if giftCode}Code <a class="olink gcode" href="/admin/gift-cards?q={giftCode}">{giftCode}</a>{/if}{#if giftCode && data.giftFor[o.number]}{' · '}{/if}{#if data.giftFor[o.number]}For {data.giftFor[o.number]}{/if}</div>{/if}
        <div class="meta omoney"><b>Total {money(o.total_cents + o.gift_card_cents)}</b>{#if fees.length}{' '}<small>({fees.join(', ')})</small>{/if}{#if o.gift_card_cents > 0}{' · '}{neverPaid ? 'Gift card' : 'Paid with gift card'} {money(o.gift_card_cents)}{#if o.total_cents > 0}{' and card '}{money(o.total_cents)}{/if}{/if}</div>
      </div>
    </div>
    <div class="obody">
      <div class="ocol">
        <div class="olabel">Customer</div>
        <div class="oname">{o.customer_name}</div>
        <div class="olinks">
          <a class="olink" href="tel:{o.phone.replace(/[^\d+]/g, '')}">{prettyPhone(o.phone)}</a>
          <a class="olink" href="mailto:{o.email}">{o.email}</a>
        </div>
        {#if o.customer_note}<div class="onote"><b>Note:</b> {o.customer_note}</div>{/if}
      </div>
      {#if o.ship}
        <div class="ocol">
          <div class="olabel">Ship to</div>
          <div class="shipto">{o.customer_name}{'\n'}{o.ship_address}</div>
          <button class="copy" type="button" onclick={() => copyAddress(o)}>{copied === o.number ? 'Copied' : 'Copy address'}</button>
          {#if track}<div class="tracked"><b>Tracking:</b> <a href={track.url} target="_blank" rel="noopener">{track.carrier ? `${track.carrier} ` : ''}{track.number}</a></div>{/if}
        </div>
      {/if}
    </div>
    {#if o.cancel_reason}<div class="meta">{o.cancel_reason === 'Cancelled by the store.' ? 'Cancelled by you.' : `Cancelled: ${o.cancel_reason}`}</div>{/if}
    {#if steps(o).length || nextStatuses(o.status).includes('cancelled') || (o.ship && (o.status === 'picked_up' || track))}
      <div class="acts">
        {#each steps(o) as to, i (to)}
          <form method="post" action="?/move" use:enhance={keep} class:shipform={o.ship && to === 'picked_up'}>
            <input type="hidden" name="number" value={o.number} /><input type="hidden" name="to" value={to} />
            {#if o.ship && to === 'picked_up'}<input class="trackin" name="tracking" placeholder="Tracking number (optional)" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Tracking number for {o.number}" />{/if}
            <button class="sbtn" class:hot={i === 0} type="submit">{(o.ship && shipButton[to]) || button[to]}</button>
          </form>
        {/each}
        {#if o.ship && (o.status === 'picked_up' || track)}
          <form class="shipform" method="post" action="?/tracking" use:enhance={keep}>
            <input type="hidden" name="number" value={o.number} />
            <input class="trackin" name="tracking" value={o.tracking} placeholder="Paste tracking number" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Tracking number for {o.number}" />
            <button class="sbtn" type="submit">{track ? 'Save tracking' : 'Add tracking'}</button>
          </form>
        {/if}
        {#if nextStatuses(o.status).includes('cancelled')}
          {#if cancelling !== o.number}<div class="cancelform"><button class="sbtn warn" type="button" onclick={() => (cancelling = o.number)}>Cancel order</button></div>{/if}
        {/if}
      </div>
    {/if}
    {#if cancelling === o.number && nextStatuses(o.status).includes('cancelled')}
      <form
        class="oconfirm"
        method="post"
        action="?/move"
        use:enhance={() =>
          async ({ result, update }) => {
            await keep()({ result, update });
            if (result.type !== 'error') cancelling = '';
          }}
      >
        <input type="hidden" name="number" value={o.number} /><input type="hidden" name="to" value="cancelled" />
        <p><b>Cancel {o.number}?</b> This does not give the money back. If the customer paid, refund them in Square too.</p>
        <button class="sbtn warn" type="submit">Yes, cancel it</button>
        <button class="sbtn" type="button" onclick={() => (cancelling = '')}>Keep it</button>
      </form>
    {/if}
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
      <ul class="rows orders">
        {#each list as o (o.number)}{@render row(o)}{/each}
      </ul>
    {/if}
  {/each}
{:else}
  <ul class="rows orders">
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
