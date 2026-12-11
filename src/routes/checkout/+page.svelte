<script lang="ts">
  import Summary from '$lib/components/Summary.svelte';
  import { fullAddress, leadTime } from '$lib/settings';
  import { prettyPhone } from '$lib/phone';
  import { money } from '$lib/money';
  import { photoForColor, photoSrc } from '$lib/photos';
  import { ratePercent } from '$lib/taxRate';
  import { US_STATES } from '$lib/usStates';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const s = $derived(data.settings);
  const lead = $derived(leadTime(s));
  const v = $derived(form?.customer);
  const e = $derived(form?.errors ?? {});
  const review = $derived(form?.review ?? null);
  const wrong = $derived(new Set([...Object.keys(e), ...(form?.shipInvalid ?? [])]));
  const bad = (name: string): 'true' | 'false' => (wrong.has(name) ? 'true' : 'false');
  const canShip = $derived(data.shipping !== null);
  let picked = $state<'pickup' | 'ship' | null>(null);
  const how = $derived(picked ?? (form?.customer?.fulfillment === 'ship' || !data.pickup ? 'ship' : 'pickup'));
  const shipping = $derived(how === 'ship' && data.shipping !== null ? data.shipping : null);
  const shipPrice = $derived(
    `${data.shipping ? money(data.shipping) : 'Free shipping'}${s.fulfillment.free_shipping_over > 0 && data.shipping ? ` · Free on orders of ${money(Math.round(s.fulfillment.free_shipping_over * 100))} or more` : ''}`,
  );
  let top: HTMLElement | undefined = $state();
  let sending = false;
  const sendOnce = (ev: SubmitEvent) => {
    if (sending) ev.preventDefault();
    sending = true;
    ev.submitter?.setAttribute('aria-disabled', 'true');
  };
  const sendAgain = () => {
    sending = false;
    for (const b of document.querySelectorAll('button[aria-disabled]')) b.removeAttribute('aria-disabled');
  };


  $effect(() => {
    if (!form || !top) return;
    const first = top.querySelector<HTMLElement>('form [aria-invalid="true"]') ?? top.querySelector<HTMLElement>('[role="alert"], .review h3');
    if (!first) return;
    if (first.matches('input, select, textarea')) first.focus({ preventScroll: true });
    else {
      first.tabIndex = -1;
      first.focus({ preventScroll: true });
    }
    first.scrollIntoView({ block: 'center' });
  });
</script>

<svelte:window onpageshow={sendAgain} />

<svelte:head>
  <title>Check out | {s.store.name}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="page" bind:this={top}>
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Check <span class="script pk">out</span></h2></div>
    {#each data.notes as n}<div class="notice" role="status">{n}</div>{/each}
    {#if form?.payProblem}<div class="notice sorry" role="alert">{form.payProblem}</div>
    {:else if wrong.size}<div class="notice sorry" role="alert">Please check the highlighted {wrong.size === 1 ? 'field' : 'fields'} below.</div>{/if}
    {#if review && v}
      <form class="panel review" method="post" onsubmit={sendOnce}>
        <h3>Please check your order</h3>
        {#if review.changed}<div class="notice" role="alert">The total changed since you last looked. Please check it again.</div>{/if}
        <ul class="oitems">
          {#each data.lines as l (l.key)}
            {@const photo = photoForColor(l.product.photos, l.color)}
            <li>
              {#if photo}<img src={photoSrc(photo.key, 'thumb', data.resizing)} alt="" />{:else}<span></span>{/if}<span>{l.product.name}{l.color ? ` (${l.color})` : ''}{#if l.qty > 1}&nbsp;× {l.qty}{/if}</span><span>{money(l.line)}</span>
            </li>
          {/each}
        </ul>
        <div class="sumrow"><span>Subtotal</span><span>{money(review.subtotal_cents)}</span></div>
        {#if review.ship}
          <div class="sumrow"><span>Shipping</span><span>{review.shipping_cents > 0 ? money(review.shipping_cents) : 'Free'}</span></div>
        {:else}
          <div class="sumrow"><span>Store pickup</span><span>Free</span></div>
        {/if}
        {#if review.tax_cents > 0}
          <div class="sumrow"><span>Sales tax ({ratePercent(review.tax_rate)})</span><span>{money(review.tax_cents)}</span></div>
        {:else if review.out_of_state}
          <div class="sumrow"><span>Sales tax <small>(outside Arkansas)</small></span><span>{money(0)}</span></div>
        {/if}
        <div class="sumrow minus"><span>Gift card <small>{review.gift_code}</small></span><span>−{money(review.gift_cents)}</span></div>
        <div class="sumrow total"><span>Left to pay</span><span>{money(review.due_cents)}</span></div>
        <p class="smallnote">
          {review.due_cents === 0 ? 'Your gift card covers all of it.' : `Your gift card takes off ${money(review.gift_cents)}. You pay the other ${money(review.due_cents)} by card on the next page.`}
          {review.card_left_cents > 0 ? `After this order the gift card still has ${money(review.card_left_cents)} on it.` : 'This uses up the gift card.'}
        </p>
        <div class="reviewwho">
          <p><b>{review.ship ? 'Ship to' : 'Pick up at the store'}</b><br />{v.customer_name}<br />{#if review.ship}<span style="white-space:pre-line">{review.ship_address}</span>{:else}{fullAddress(s)}{/if}</p>
          <p><b>We’ll reach you at</b><br />{v.email}<br />{prettyPhone(v.phone)}</p>
        </div>
        {#each Object.entries(v) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
        <input type="hidden" name="reviewed_due" value={review.due_cents} />
        <input type="hidden" name="checkout_token" value={data.token} />
        <button class="btn btn-hot" type="submit" name="confirm" value="1" style="font-size:18px;min-height:56px;width:100%">{review.due_cents === 0 ? 'Place order' : 'Continue to payment'}</button>
        <button class="btn btn-line" type="submit" name="edit" value="1" style="width:100%;margin-top:10px">Go back and change something</button>
        {#if review.due_cents === 0}<p class="smallnote" style="text-align:center">Nothing is taken from the gift card until you tap Place order.</p>{/if}
      </form>
    {:else}
    <div class="bagpage">
      <form class="panel co" method="post" novalidate onsubmit={sendOnce}>
        <input type="hidden" name="checkout_token" value={data.token} />
        {#if data.pickup && canShip}
          <fieldset>
            <legend>How do you want to get it?</legend>
            <label class="opt"
              ><input type="radio" name="fulfillment" value="pickup" checked={how === 'pickup'} onchange={() => (picked = 'pickup')} /><span><b>Pick up at the store</b><small>{fullAddress(s)} · Free</small></span></label
            >
            <label class="opt"><input type="radio" name="fulfillment" value="ship" checked={how === 'ship'} onchange={() => (picked = 'ship')} /><span><b>Ship it to me</b><small>{shipPrice}</small></span></label>
          </fieldset>
        {:else if canShip}
          <p class="oneway"><b>Shipping</b> · {shipPrice}<input type="hidden" name="fulfillment" value="ship" /></p>
        {:else}
          <p class="oneway"><b>Pick up at the store</b> · Free<small>{fullAddress(s)}</small><input type="hidden" name="fulfillment" value="pickup" /></p>
        {/if}
        {#if how === 'ship' && canShip}
          <fieldset class="shipto">
            <legend>Ship to</legend>
            {#if e.ship_address}<span class="err" id="ship_problem" role="alert">{e.ship_address}</span>{/if}
            <div class="field">
              <label for="ship_line1">Street address</label><input id="ship_line1" name="ship_line1" autocomplete="shipping address-line1" defaultValue={v?.ship_line1 ?? ''} required aria-invalid={bad('ship_line1')} aria-describedby={e.ship_address ? 'ship_problem' : undefined} />
            </div>
            <div class="field">
              <label for="ship_line2">Apartment, suite (optional)</label><input id="ship_line2" name="ship_line2" autocomplete="shipping address-line2" defaultValue={v?.ship_line2 ?? ''} />
            </div>
            <div class="csz">
              <div class="field">
                <label for="ship_city">City</label><input id="ship_city" name="ship_city" autocomplete="shipping address-level2" defaultValue={v?.ship_city ?? ''} required aria-invalid={bad('ship_city')} aria-describedby={e.ship_address ? 'ship_problem' : undefined} />
              </div>
              <div class="field">
                <label for="ship_state">State</label><select id="ship_state" name="ship_state" autocomplete="shipping address-level1" required aria-invalid={bad('ship_state')} aria-describedby={e.ship_address ? 'ship_problem' : undefined}>
                  {#each US_STATES as [code, name] (code)}<option value={code} selected={code === (v?.ship_state || 'AR')}>{name}</option>{/each}
                </select>
              </div>
              <div class="field">
                <label for="ship_zip">ZIP code</label><input id="ship_zip" name="ship_zip" autocomplete="shipping postal-code" inputmode="numeric" maxlength="10" defaultValue={v?.ship_zip ?? ''} required aria-invalid={bad('ship_zip')} aria-describedby={e.ship_address ? 'ship_problem' : undefined} />
              </div>
            </div>
            {#if s.fulfillment.shipping_note}<p class="hint">{s.fulfillment.shipping_note}</p>{/if}
          </fieldset>
        {/if}
        <div class="field">
          <label for="customer_name">Your name</label><input
            id="customer_name"
            name="customer_name"
            autocomplete="name"
            defaultValue={v?.customer_name ?? ''}
            required
            aria-invalid={e.customer_name ? 'true' : 'false'}
            aria-describedby={e.customer_name ? 'customer_name_problem' : undefined}
          />{#if e.customer_name}<span class="err" id="customer_name_problem">{e.customer_name}</span>{/if}
        </div>
        <div class="field">
          <label for="email">Email</label><input
            id="email"
            name="email"
            type="email"
            autocomplete="email"
            inputmode="email"
            defaultValue={v?.email ?? ''}
            required
            aria-invalid={e.email ? 'true' : 'false'}
            aria-describedby={e.email ? 'email_problem' : undefined}
          /><span class="hint">Your receipt and order emails go here.</span>{#if e.email}<span class="err" id="email_problem">{e.email}</span>{/if}
        </div>
        <div class="field">
          <label for="phone">Phone</label><input
            id="phone"
            name="phone"
            type="tel"
            autocomplete="tel"
            inputmode="tel"
            defaultValue={v?.phone ?? ''}
            required
            aria-invalid={e.phone ? 'true' : 'false'}
            aria-describedby={e.phone ? 'phone_problem' : undefined}
          />{#if e.phone}<span class="err" id="phone_problem">{e.phone}</span>{/if}
        </div>
        <div class="field">
          <label for="customer_note">Note for the shop (optional)</label><textarea id="customer_note" name="customer_note" rows="2" defaultValue={v?.customer_note ?? ''}></textarea>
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
              defaultValue={v?.gift_code ?? ''}
              aria-invalid={e.gift_code ? 'true' : 'false'}
              aria-describedby={e.gift_code ? 'gift_problem' : undefined}
            /><span class="hint">The gift card balance comes off your total. Any balance left stays on the card. You’ll see the numbers before anything is taken.</span>{#if e.gift_code}<span class="err" id="gift_problem" role="alert">{e.gift_code}</span>{/if}
          </div>
        {/if}
        {#if s.catalog.made_to_order}
          <p class="leadbox">
            <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-clock" /></svg><span
              ><b>{how === 'ship' ? (lead ? `Arrives in about ${lead}` : 'Shipped to your door') : lead ? `Ready in about ${lead}` : 'Ready for you'}</b>{how === 'ship' ? 'Shipped straight to your door.' : `We'll let you know when it's ready.`}</span
            >
          </p>
        {/if}
        <button class="btn btn-hot" type="submit" style="font-size:18px;min-height:56px">Continue to payment</button>
        <p class="smallnote">{data.pickup ? 'Returns, pickup and privacy' : 'Returns, shipping and privacy'}: see our <a href="/policies" style="text-decoration:underline">store policies</a> and <a href="/shipping" style="text-decoration:underline">taxes &amp; shipping</a>.</p>
      </form>
      <Summary
        lines={data.lines.map((l) => ({ name: l.color ? `${l.product.name} (${l.color})` : l.product.name, photo: photoForColor(l.product.photos, l.color)?.key ?? null, qty: l.qty, line: l.line }))}
        total={data.subtotal}
        resizing={data.resizing}
        {shipping}
        taxLater={data.settings.fulfillment.collect_sales_tax}
      />
    </div>
    {/if}
  </div>
</div>
