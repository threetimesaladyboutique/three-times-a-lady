<script lang="ts">
  import { ratePercent } from '$lib/taxRate';
  import { page } from '$app/state';
  import { money, moneyShort } from '$lib/money';
  import { photoSrc } from '$lib/photos';
  import { fullAddress, leadTime } from '$lib/settings';
  import { trackingInfo } from '$lib/tracking';
  import { shippedOutsideArkansas } from '$lib/usStates';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const s = $derived(data.settings);
  const o = $derived(data.order);
  const publicHost = $derived(page.url.host.replace(/^www\./, ''));
  const paid = $derived(o.status !== 'pending_payment' && o.status !== 'cancelled');
  const lead = $derived(leadTime(s));
  const track = $derived(o.ship && o.status === 'picked_up' ? trackingInfo(o.tracking) : null);
  const statusLabel: Record<string, string> = {
    paid: 'Paid. We’re getting it ready for you.',
    ordered: 'Ordered. We’ll let you know when it’s in.',
    ready: 'Ready for pickup',
    picked_up: 'Picked up',
  };
  const shipLabel: Record<string, string> = {
    paid: 'Paid. We’re getting it ready for you.',
    ordered: 'Ordered. It’s on its way to your door soon.',
    ready: 'Getting it ready to ship.',
    picked_up: 'Shipped',
  };
  let copied = $state(false);
  async function copyCode(code: string) {
    await navigator.clipboard.writeText(code);
    copied = true;
    setTimeout(() => (copied = false), 2500);
  }
</script>

<svelte:head>
  <title>Order {o.number} | {s.store.name}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="page">
  <div class="wrap paytest">
    <div class="panel done">
      {#if paid}
        <div class="check"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-check" /></svg></div>
        <h2>Thank <span class="script pk">you!</span></h2>
        {#if o.kind === 'gift_card'}<p>Your gift card is ready. Your receipt number is <b>{o.number}</b>.</p>
        {:else}<p>Your order <b>{o.number}</b> is in. Thank you!</p>{/if}
        {#if o.is_test}<p class="notice">This was a <b>test</b> order. No money was taken.</p>{/if}
        {#if o.kind === 'gift_card'}
          {#if data.giftCard}
            <div class="giftcode" class:void={data.giftCard.void}>
              <p class="script pk" style="font-size:28px;margin:0">{s.store.name}</p>
              <p style="margin:4px 0">Digital gift card · <b>{moneyShort(data.giftCard.amount_cents)}</b></p>
              {#if data.giftCard.to_name}<p style="margin:4px 0">For {data.giftCard.to_name}</p>{/if}
              {#if data.giftCard.message}<p style="margin:4px 0;font-style:italic">“{data.giftCard.message}”</p>{/if}
              <p class="code">{data.giftCard.code}</p>
              {#if !data.giftCard.void}<button class="btn btn-line copycode" type="button" onclick={() => copyCode(data.giftCard!.code)}>{copied ? 'Copied' : 'Copy code'}</button><span class="visually-hidden" role="status">{copied ? 'Gift card code copied.' : ''}</span>{/if}
              <p class="smallnote" style="margin:0">Use this code at checkout on {publicHost}. Balance left: {money(data.giftCard.balance_cents)}</p>
            </div>
            {#if data.giftCard.void}<p class="notice sorry">This gift card has been voided. Please call the store.</p>
            {:else if data.giftCard.balance_cents > 0}<p>Print this page, or copy the code and text or email it to them.</p>
            {:else}<p>This gift card has been used up.</p>{/if}
          {:else}
            <p>Your gift card is being made. <a href={`?key=${o.access_key}`}>Refresh this page</a> in a moment.</p>
          {/if}
        {:else}
        <p><b>Status:</b> {(o.ship ? shipLabel : statusLabel)[o.status]}</p>
        {/if}
        {#if o.refunded_cents > 0}<p class="notice">Refunded: <b>{money(o.refunded_cents)}</b></p>{/if}
      {:else if o.status === 'cancelled'}
        <h2>Order <span class="script pk">cancelled</span></h2>
        <p>{o.cancel_reason}</p>
      {:else}
        <h2>Not finished <span class="script pk">yet</span></h2>
        <p>This checkout wasn't paid.</p>
        {#if o.payment_driver === 'square'}<p>Just paid? It can take a moment to show here. <a href={`?key=${o.access_key}`}>Refresh this page</a>.</p>{/if}
        {#if data.payUrl}<a class="btn btn-hot" href={data.payUrl}>Finish paying</a>{/if}
      {/if}
      <ul class="oitems">
        {#each o.items as item}
          <li>
            {#if item.photo_key}<img src={photoSrc(item.photo_key, 'thumb', data.resizing)} alt="" />{:else}<span></span>{/if}<span
              >{item.name}{#if item.quantity > 1}&nbsp;× {item.quantity}{/if}</span
            ><span>{money(item.line_total_cents)}</span>
          </li>
        {/each}
      </ul>
      {#if o.ship}<div class="sumrow"><span>Shipping</span><span>{o.shipping_cents > 0 ? money(o.shipping_cents) : 'Free'}</span></div>{/if}
      {#if o.tax_cents > 0}<div class="sumrow"><span>Sales tax ({ratePercent(o.tax_rate)})</span><span>{money(o.tax_cents)}</span></div>
      {:else if shippedOutsideArkansas(o, s.fulfillment.collect_sales_tax)}<div class="sumrow"><span>Sales tax <small>(outside Arkansas)</small></span><span>{money(0)}</span></div>{/if}
      {#if o.gift_card_cents > 0}<div class="sumrow"><span>Gift card</span><span>−{money(o.gift_card_cents)}</span></div>{/if}
      <div class="sumrow total"><span>{o.gift_card_cents > 0 ? 'Total after gift card' : 'Total'}</span><span>{money(o.total_cents)}</span></div>
      {#if paid && o.ship && o.kind !== 'gift_card'}
        <div style="text-align:left;margin-top:16px">
          <p>
            <b>What's next:</b>
            {#if s.catalog.made_to_order}Ordered just for you{lead ? `, ships in about ${lead}` : ''}.{/if} We'll ship it to your door:
          </p>
          <p style="white-space:pre-line">{o.customer_name}{'\n'}{o.ship_address}</p>
          {#if track}<p><b>Tracking:</b> <a href={track.url} target="_blank" rel="noopener">{track.carrier ? `${track.carrier} ` : ''}{track.number}</a></p>{/if}
          {#if s.fulfillment.shipping_note}<p>{s.fulfillment.shipping_note}</p>{/if}
        </div>
      {:else if paid && o.kind !== 'gift_card'}
        <div style="text-align:left;margin-top:16px">
          <p>
            <b>What's next:</b>
            {#if s.catalog.made_to_order}Ordered just for you{lead ? `, ready in about ${lead}` : ''}.{/if} We'll let you know when it's ready. Then come by {fullAddress(s)}{#if s.store.address_note}{` (${s.store.address_note})`}{/if}.
          </p>
          {#if s.fulfillment.pickup_instructions}<p>{s.fulfillment.pickup_instructions}</p>{/if}
        </div>
      {/if}
      <a class="btn btn-line" style="margin-top:10px" href="/#shop">Keep shopping</a>
    </div>
  </div>
</div>
