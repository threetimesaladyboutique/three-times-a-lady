<script lang="ts">
  import Summary from '$lib/components/Summary.svelte';
  import { fullAddress, leadTime } from '$lib/settings';
  import { money } from '$lib/money';
  import { photoForColor } from '$lib/photos';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const s = $derived(data.settings);
  const lead = $derived(leadTime(s));
  const v = $derived(form?.customer);
  const e = $derived(form?.errors ?? {});
  const canShip = $derived(data.shipping !== null);
  let picked = $state<'pickup' | 'ship' | null>(null);
  const how = $derived(picked ?? (form?.customer?.fulfillment === 'ship' || !data.pickup ? 'ship' : 'pickup'));
  const shipping = $derived(how === 'ship' && data.shipping !== null ? data.shipping : null);
</script>

<svelte:head>
  <title>Check out | {s.store.name}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="page">
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Check <span class="script pk">out</span></h2></div>
    {#each data.notes as n}<div class="notice" role="status">{n}</div>{/each}
    {#if form && 'payProblem' in form}<div class="notice sorry" role="alert">{form.payProblem}</div>
    {:else if form?.errors}<div class="notice sorry" role="alert">Please check the highlighted fields below.</div>{/if}
    <div class="bagpage">
      <form class="panel co" method="post" novalidate>
        <fieldset>
          <legend>How do you want to get it?</legend>
          {#if data.pickup}
          <label class="opt"
            ><input type="radio" name="fulfillment" value="pickup" checked={how === 'pickup'} onchange={() => (picked = 'pickup')} /><span><b>Pick up at the store</b><small>{fullAddress(s)} · Free</small></span></label
          >
          {/if}
          {#if canShip}
            <label class="opt"
              ><input type="radio" name="fulfillment" value="ship" checked={how === 'ship'} onchange={() => (picked = 'ship')} /><span
                ><b>Ship it to me</b><small
                  >{data.shipping ? money(data.shipping) : 'Free shipping'}{s.fulfillment.free_shipping_over > 0 && data.shipping
                    ? ` · Free on orders of ${money(Math.round(s.fulfillment.free_shipping_over * 100))} or more`
                    : ''}</small
                ></span
              ></label
            >
          {/if}
        </fieldset>
        {#if how === 'ship' && canShip}
          <fieldset class="shipto">
            <legend>Ship to</legend>
            {#if e.ship_address}<span class="err" role="alert">{e.ship_address}</span>{/if}
            <div class="field">
              <label for="ship_line1">Street address</label><input id="ship_line1" name="ship_line1" autocomplete="shipping address-line1" value={v?.ship_line1 ?? ''} required />
            </div>
            <div class="field">
              <label for="ship_line2">Apartment, suite (optional)</label><input id="ship_line2" name="ship_line2" autocomplete="shipping address-line2" value={v?.ship_line2 ?? ''} />
            </div>
            <div class="field">
              <label for="ship_city">City</label><input id="ship_city" name="ship_city" autocomplete="shipping address-level2" value={v?.ship_city ?? ''} required />
            </div>
            <div class="field">
              <label for="ship_state">State</label><input
                id="ship_state"
                name="ship_state"
                autocomplete="shipping address-level1"
                maxlength="2"
                placeholder="AR"
                value={v?.ship_state ?? ''}
                required
              />
            </div>
            <div class="field">
              <label for="ship_zip">ZIP code</label><input id="ship_zip" name="ship_zip" autocomplete="shipping postal-code" inputmode="numeric" maxlength="10" value={v?.ship_zip ?? ''} required />
            </div>
            {#if s.fulfillment.shipping_note}<p class="hint">{s.fulfillment.shipping_note}</p>{/if}
          </fieldset>
        {/if}
        <div class="field">
          <label for="customer_name">Your name</label><input
            id="customer_name"
            name="customer_name"
            autocomplete="name"
            value={v?.customer_name ?? ''}
            required
            aria-invalid={e.customer_name ? 'true' : 'false'}
          />{#if e.customer_name}<span class="err">{e.customer_name}</span>{/if}
        </div>
        <div class="field">
          <label for="email">Email</label><input
            id="email"
            name="email"
            type="email"
            autocomplete="email"
            inputmode="email"
            value={v?.email ?? ''}
            required
            aria-invalid={e.email ? 'true' : 'false'}
          /><span class="hint">Your receipt and order emails go here.</span>{#if e.email}<span class="err">{e.email}</span>{/if}
        </div>
        <div class="field">
          <label for="phone">Phone</label><input
            id="phone"
            name="phone"
            type="tel"
            autocomplete="tel"
            inputmode="tel"
            value={v?.phone ?? ''}
            required
            aria-invalid={e.phone ? 'true' : 'false'}
          />{#if e.phone}<span class="err">{e.phone}</span>{/if}
        </div>
        <div class="field">
          <label for="customer_note">Note for the shop (optional)</label><textarea id="customer_note" name="customer_note" rows="2">{v?.customer_note ?? ''}</textarea>
        </div>
        {#if s.store.gift_cards_on}
          <div class="field">
            <label for="gift_code">Gift card code (optional)</label><input
              id="gift_code"
              name="gift_code"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="GIFT-XXXX-XXXX-XXXX"
              value={v && 'gift_code' in v ? v.gift_code : ''}
              aria-invalid={e.gift_code ? 'true' : 'false'}
            /><span class="hint">The gift card balance comes off your total. Any balance left stays on the card.</span>{#if e.gift_code}<span class="err" role="alert">{e.gift_code}</span>{/if}
          </div>
        {/if}
        {#if s.catalog.made_to_order}
          <p class="leadbox">
            <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-clock" /></svg><span
              ><b>Ordered just for you</b>{how === 'ship' ? `${lead ? `Ships in about ${lead}, ` : 'Shipped '}straight to your door.` : `${lead ? `Ready in about ${lead}. ` : ''}We'll let you know when it's in.`}</span
            >
          </p>
        {/if}
        <button class="btn btn-hot" type="submit" style="font-size:18px;min-height:56px">Continue to payment</button>
        <p class="smallnote">Returns, pickup and privacy: see our <a href="/policies" style="text-decoration:underline">store policies</a>.</p>
      </form>
      <Summary
        lines={data.lines.map((l) => ({ name: l.color ? `${l.product.name} (${l.color})` : l.product.name, photo: photoForColor(l.product.photos, l.color)?.key ?? null, qty: l.qty, line: l.line }))}
        total={data.subtotal}
        resizing={data.resizing}
        {shipping}
        taxLater={data.settings.fulfillment.collect_sales_tax}
      />
    </div>
  </div>
</div>
