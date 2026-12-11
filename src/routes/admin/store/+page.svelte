<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep, settle } from '$lib/adminForms';
  import PhotoPicker from '$lib/components/admin/PhotoPicker.svelte';
  import RowsEditor from '$lib/components/admin/RowsEditor.svelte';
  import Toast from '$lib/components/admin/Toast.svelte';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const kept = <K extends string>(key: K) => (form && key in form ? (form as unknown as Record<K, unknown>)[key] : undefined);
  const banner = $derived((kept('banner') as typeof data.banner | undefined) ?? data.banner);
  const about = $derived((kept('about') as Partial<typeof data.about> | undefined) ?? data.about);
  const home = $derived((kept('home') as typeof data.home | undefined) ?? data.home);
  const contact = $derived((kept('contact') as typeof data.contact | undefined) ?? data.contact);
  const pickup = $derived((kept('pickup') as typeof data.pickup | undefined) ?? data.pickup);
  const hours = $derived((kept('hours') as typeof data.hours | undefined) ?? data.hours);
  const closures = $derived((kept('closures') as typeof data.closures | undefined) ?? data.closures);
  const emails = $derived((kept('emails') as typeof data.emails | undefined) ?? data.emails);
  const gift = $derived((kept('gift') as typeof data.gift | undefined) ?? data.gift);
  let photoSends = $state(0);
  const photoSent = () => async ({ result, update }: Parameters<ReturnType<typeof keep>>[0]) => {
    try {
      await settle(result, update);
    } finally {
      photoSends++;
    }
  };
  const sections = [
    ['story', 'Your story'],
    ['home', 'Top of the home page'],
    ['contact', 'Phone and address'],
    ['hours', 'Hours'],
    ['closed', 'Closed days'],
    ['pickup', 'Shipping, taxes and returns'],
    ['gift', 'Gift cards'],
    ['banner', 'Banner'],
    ['colors', 'Colors'],
    ['emails', 'Order emails'],
  ] as const;
</script>

<div class="headrow">
  <h1>Store info</h1>
  <a class="sbtn" href="/admin/changes">Recent changes</a>
</div>
<p class="help">Each part saves on its own and shows on your site right away. Every save can be undone.</p>
<div class="storegrid">
<nav class="jump" aria-label="Jump to">
  {#each sections as [id, name] (id)}<a href="#{id}">{name}</a>{/each}
</nav>
<Toast result={form} back="/admin/store" />
<div class="storecards">

{#snippet kitForm()}
  <form method="post" action="?/kit" enctype="multipart/form-data" class="stack" use:enhance={keep}>
    <div class="field">
      <label for="kit-files">Pick every file in the kit folder at once</label>
      <span class="hint">The kit file ends in .json; pick it together with its logo and photo files.</span>
      <input id="kit-files" name="kit" type="file" multiple accept=".json,application/json,image/png,image/jpeg,image/webp" />
    </div>
    <button class="btn btn-hot" type="submit">Set up the store</button>
  </form>
{/snippet}

{#if data.newStore}
  <details class="helper kit-first">
    <summary>For your website helper</summary>
    <h2 id="kit">Set up from a kit</h2>
    <p class="help">Got a setup kit from HoggBuilt? It fills in your name, address, hours, words, colors and logos in one step.</p>
    {@render kitForm()}
  </details>
{/if}

{#snippet photoSpot(spot: string, title: string, hint: string, key: string | null)}
  <div class="photospot">
    {#if key}<img class="store-photo" src="/photos/{key}" alt="" />{/if}
    <form method="post" action="?/photo" enctype="multipart/form-data" class="stack" use:enhance={photoSent}>
      <input type="hidden" name="spot" value={spot} />
      {#key `${key}|${photoSends}`}
        <PhotoPicker label={key ? `Change ${title.toLowerCase()}` : `Add ${title.toLowerCase()}`} {hint} max={1} sendOnPick={true} />
      {/key}
    </form>
    {#if key}
      <form method="post" action="?/clearPhoto" use:enhance={keep}><input type="hidden" name="spot" value={spot} /><button class="sbtn" type="submit">Remove this photo</button></form>
    {/if}
  </div>
{/snippet}

<section class="apanel" aria-labelledby="story">
<h2 id="story">Your story</h2>
{@render photoSpot('about', 'Your photo', '(shows next to your story)', data.aboutPhoto)}
<form method="post" action="?/about" class="stack" use:enhance={keep}>
  <label class="check"><input type="checkbox" name="enabled" checked={about.enabled} /> Show your story on the site</label>
  <div class="field"><label for="lead">First line</label><input id="lead" name="lead" value={about.lead} maxlength="400" /></div>
  <div class="field"><label for="quote">Quote</label><input id="quote" name="quote" value={about.quote} maxlength="400" /></div>
  <div class="field">
    <label for="story-text">Your story</label>
    {#if data.about.story_is_sample}<span class="hint">This is sample text. Write your own and save.</span>{/if}
    <textarea id="story-text" name="story" rows="7" maxlength="4000">{about.story}</textarea>
  </div>
  <button class="btn btn-hot" type="submit">Save your story</button>
</form>

</section>

<section class="apanel" aria-labelledby="home">
<h2 id="home">Top of the home page</h2>
{@render photoSpot('home', 'Top photo', '(the big photo at the top of the home page)', data.homePhoto)}
<form method="post" action="?/home" class="stack" use:enhance={keep}>
  <div class="field"><label for="hero-title">Headline</label><input id="hero-title" name="hero_title" value={home.hero_title} maxlength="200" /></div>
  <div class="field"><label for="hero-script">Script words after it</label><input id="hero-script" name="hero_script" value={home.hero_script} maxlength="200" /></div>
  <div class="field"><label for="hero-text">Line under it</label><textarea id="hero-text" name="hero_text" rows="3" maxlength="600">{home.hero_text}</textarea></div>
  <button class="btn btn-hot" type="submit">Save home page words</button>
</form>

</section>

<section class="apanel" aria-labelledby="contact">
<h2 id="contact">Phone and address</h2>
<form method="post" action="?/contact" class="stack" use:enhance={keep}>
  <div class="field"><label for="phone">Store phone</label><input id="phone" name="phone" type="tel" autocomplete="tel" value={contact.phone} maxlength="40" /></div>
  <div class="field"><label for="addr1">Street</label><input id="addr1" name="address_line1" autocomplete="address-line1" value={contact.address_line1} maxlength="200" /></div>
  <div class="field"><label for="addr2">Suite <span class="hint">(optional)</span></label><input id="addr2" name="address_line2" autocomplete="address-line2" value={contact.address_line2} maxlength="200" /></div>
  <div class="field"><label for="city">City</label><input id="city" name="city" autocomplete="address-level2" value={contact.city} maxlength="100" /></div>
  <div class="two">
    <div class="field"><label for="state">State</label><input id="state" name="state" autocomplete="address-level1" autocapitalize="characters" value={contact.state} maxlength="20" /></div>
    <div class="field"><label for="zip">ZIP</label><input id="zip" name="zip" autocomplete="postal-code" value={contact.zip} maxlength="20" inputmode="numeric" /></div>
  </div>
  <div class="field"><label for="addr-note">How to find you <span class="hint">(optional)</span></label><input id="addr-note" name="address_note" value={contact.address_note} maxlength="200" /></div>
  <div class="field">
    <label for="facebook">Facebook page link <span class="hint">(optional)</span></label>
    <input id="facebook" name="facebook_url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" value={contact.facebook_url} maxlength="300" aria-describedby="facebook-hint" />
    <span class="hint" id="facebook-hint">Like: facebook.com/yourpage</span>
  </div>
  <button class="btn btn-hot" type="submit">Save phone and address</button>
</form>

</section>

<section class="apanel" aria-labelledby="hours">
<h2 id="hours">Hours</h2>
{#if pickup.online_only}<p class="help">Your shop is set to online only, so these hours don’t show on your website.</p>{/if}
<form method="post" action="?/hours" class="stack" use:enhance={keep}>
  {#key JSON.stringify(hours)}
    <RowsEditor rows={hours} what="hours row" addLabel="Add a row" columns={[{ name: 'label', label: 'Days', placeholder: 'Monday – Friday', maxlength: 60 }, { name: 'value', label: 'Hours', placeholder: '10 AM – 5 PM', maxlength: 60 }]} />
  {/key}
  <button class="btn btn-hot" type="submit">Save hours</button>
</form>

</section>

<section class="apanel" aria-labelledby="closed">
<h2 id="closed">Closed days</h2>
<p class="help">These show on your site as “Coming up: Closed …” for the next 60 days.</p>
<form method="post" action="?/closures" class="stack" use:enhance={keep}>
  {#key JSON.stringify(closures)}
    <RowsEditor rows={closures} what="closed day" addLabel="Add a closed day" columns={[{ name: 'date', label: 'Day', type: 'date' }, { name: 'note', label: 'Why', placeholder: 'Christmas', maxlength: 60 }]} />
  {/key}
  <button class="btn btn-hot" type="submit">Save closed days</button>
</form>

</section>

<section class="apanel" aria-labelledby="pickup">
<h2 id="pickup">Shipping, taxes and returns</h2>
<form method="post" action="?/pickup" class="stack" use:enhance={keep}>
  <h3 class="sub">Your purses</h3>
  <label class="check"><input type="checkbox" name="made_to_order" checked={pickup.made_to_order} /> Purses are ordered for each customer</label>
  <div class="field"><label for="lead-time">How long they take</label><input id="lead-time" name="lead_time" value={pickup.lead_time} maxlength="60" aria-describedby="lead-hint" /><span class="hint" id="lead-hint">Like: 2–3 weeks</span></div>
  <label class="check"><input type="checkbox" name="show_sold" checked={pickup.show_sold} /> Keep sold purses on the site, marked Sold</label>
  <h3 class="sub">Online only</h3>
  <label class="check"><input type="checkbox" name="online_only" checked={pickup.online_only} /> My shop is online only (hides my address, hours and the Visit section, and turns off store pickup)</label>
  <h3 class="sub">Pickup</h3>
  <label class="check pickup-switch"><input type="checkbox" name="pickup_on" checked={pickup.pickup_on} /> Offer store pickup at checkout</label>
  <div class="field"><label for="pickup-text">Pickup instructions <span class="hint">(shown at checkout when pickup is offered)</span></label><textarea id="pickup-text" name="pickup_instructions" rows="3" maxlength="1000">{pickup.pickup_instructions}</textarea></div>
  <h3 class="sub" id="shipping">Shipping</h3>
  <label class="check"><input type="checkbox" name="shipping_on" checked={pickup.shipping_on} /> Offer shipping at checkout</label>
  <div class="field"><label for="ship-price">Shipping price ($)</label><input id="ship-price" name="shipping_price" inputmode="decimal" value={pickup.shipping_price} placeholder="9.95" aria-describedby="ship-price-hint" /><span class="hint" id="ship-price-hint">One flat price per order. Needed before shipping can be turned on.</span></div>
  <div class="field"><label for="ship-free">Free shipping when the order is at least ($)</label><input id="ship-free" name="free_shipping_over" inputmode="decimal" value={pickup.free_shipping_over} placeholder="Leave empty for none" /></div>
  <div class="field"><label for="ship-note">Shipping note <span class="hint">(shown at checkout)</span></label><textarea id="ship-note" name="shipping_note" rows="2" maxlength="1000">{pickup.shipping_note}</textarea></div>
  <h3 class="sub">Sales tax</h3>
  <label class="check"><input type="checkbox" name="collect_sales_tax" checked={pickup.collect_sales_tax} /> Charge Arkansas sales tax (figured from where it ships)</label>
  <div class="field"><label for="taxes">Sales tax note <span class="hint">(shown on your Taxes | Shipping page)</span></label><textarea id="taxes" name="taxes" rows="3" maxlength="2000">{pickup.taxes}</textarea></div>
  <h3 class="sub">Returns</h3>
  <div class="field"><label for="returns">Return policy</label><textarea id="returns" name="returns" rows="3" maxlength="2000">{pickup.returns}</textarea></div>
  <button class="btn btn-hot" type="submit">Save shipping, taxes and returns</button>
</form>

</section>

<section class="apanel" aria-labelledby="gift">
<h2 id="gift">Gift cards</h2>
<p class="help">Sell your own digital gift cards on the website. Shoppers pay by card and get a code to use at checkout. See every card and its balance under <a href="/admin/gift-cards">Gift cards</a>.</p>
<form method="post" action="?/gift" class="stack" use:enhance={keep}>
  <label class="check"><input type="checkbox" name="gift_cards_on" checked={gift.gift_cards_on} /> Sell gift cards on the website (adds “Digital gift cards” to the Shop the Store menu)</label>
  <div class="field"><label for="gift-text">Words on your gift card page <span class="hint">(leave empty to use the standard words)</span></label><textarea id="gift-text" name="gift_card_text" rows="3" maxlength="2000">{gift.gift_card_text}</textarea></div>
  <button class="btn btn-hot" type="submit">Save gift cards</button>
</form>
</section>

<section class="apanel" aria-labelledby="banner">
<h2 id="banner">Banner</h2>
<p class="help">A strip across the top of your site for a sale or an announcement.</p>
<form method="post" action="?/banner" class="stack" use:enhance={keep}>
  <label class="check"><input type="checkbox" name="enabled" checked={banner.enabled} /> Show the banner</label>
  <div class="field"><label for="headline">Headline</label><input id="headline" name="headline" value={banner.headline} maxlength="200" /></div>
  <div class="field"><label for="btext">Text</label><input id="btext" name="text" value={banner.text} maxlength="400" /></div>
  <div class="two">
    <div class="field"><label for="starts">Starts <span class="hint">(optional)</span></label><input id="starts" name="starts_on" type="date" value={banner.starts_on ?? ''} /></div>
    <div class="field"><label for="ends">Ends <span class="hint">(optional)</span></label><input id="ends" name="ends_on" type="date" value={banner.ends_on ?? ''} /></div>
  </div>
  <button class="btn btn-hot" type="submit">Save banner</button>
</form>

</section>

<section class="apanel" aria-labelledby="colors">
<h2 id="colors">Colors</h2>
<p class="help">These change the colors and the script font across your whole site. This store manager keeps its own colors, so it always stays readable.</p>
<form method="post" action="?/theme" class="stack" use:enhance={keep}>
  {#each data.colors as c (c.key)}
    <div class="field color-row">
      <input id="color-{c.key}" name={c.key} type="color" value={data.theme[c.key]} />
      <label for="color-{c.key}">{c.label}</label>
    </div>
  {/each}
  <div class="field">
    <label for="font-script">Script font</label>
    <select id="font-script" name="font_script">
      {#each data.fonts as f (f)}<option value={f} selected={f === data.theme.font_script}>{f}</option>{/each}
    </select>
  </div>
  <button class="btn btn-hot" type="submit">Save colors</button>
</form>
<form method="post" action="?/starterColors" use:enhance={keep}><button class="sbtn" type="submit">Go back to the starter colors</button></form>

</section>

<section class="apanel" aria-labelledby="emails">
<h2 id="emails">Order emails</h2>
<p class="help">Each paid order is emailed to these addresses, and so is a short to-do list each morning.</p>
<form method="post" action="?/emails" class="stack" use:enhance={keep}>
  <div class="field"><label for="notify">Send new orders to</label><span class="hint">Up to 5 addresses, separated by commas</span><input id="notify" name="notify" type="text" inputmode="email" autocomplete="email" value={emails.notify} /></div>
  <div class="field">
    <label for="from">Send from</label>
    <span class="hint" id="from-hint">{data.emails.from ? 'This was set up for you. Leave it as is.' : 'Not set up yet. Order emails stay off until it is. Your website helper sets this up for you.'}</span>
    <input id="from" name="from" type="email" value={emails.from} aria-describedby="from-hint" />
    <details class="helper">
      <summary>For your website helper</summary>
      <small class="tech">An address on the store’s own domain, like orders@yourshop.com, with Email Routing turned on for it in Cloudflare.</small>
    </details>
  </div>
  <button class="btn btn-hot" type="submit">Save email addresses</button>
</form>
<form class="testmail" method="post" action="?/testEmail" use:enhance={keep}>
  <button class="sbtn" type="submit">Send a test order email</button>
  <span class="hint">Sends a sample order, marked TEST, to those addresses so you can check they arrive.</span>
</form>
</section>

{#if !data.newStore}
  <details class="helper">
    <summary>For your website helper</summary>
    <h2 id="kit">Set up from a kit</h2>
    <p class="help">Loads a HoggBuilt setup kit again. It changes the parts the kit fills in, and you can undo it under Recent changes.</p>
    {@render kitForm()}
  </details>
{/if}
</div>
</div>
