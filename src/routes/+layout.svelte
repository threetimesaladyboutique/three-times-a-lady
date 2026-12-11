<script lang="ts">
  import type { Snippet } from 'svelte';
  import SvgDefs from '$lib/components/SvgDefs.svelte';
  import Lockup from '$lib/components/Lockup.svelte';
  import '$lib/fonts.css';
  import { fullAddress, headerLockup, motif, onlineOnly, telHref, themeCss } from '$lib/settings';
  import EmailSignup from '$lib/components/EmailSignup.svelte';
  import { partShown } from '$lib/pageLayout';
  import { page } from '$app/state';
  import type { LayoutData } from './$types';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();
  const s = $derived(data.settings);
  const bagCount = $derived<number>(page.data.bagCount ?? data.bagCount);
  const lockup = $derived(headerLockup(s));
  const footLogo = $derived(s.store.logo_footer || s.store.logo_tall || s.store.logo);
  const themeTag = $derived(`<style>${themeCss(s)}</style>`);
  let menuOpen = $state(false);
  let menu: HTMLDetailsElement | undefined = $state();
  function closeOutside(e: MouseEvent) {
    if (menuOpen && menu && !menu.contains(e.target as Node)) menuOpen = false;
  }
  function closeWhenFocusLeaves(e: FocusEvent) {
    if (menuOpen && e.relatedTarget instanceof Node && !menu?.contains(e.relatedTarget)) menuOpen = false;
  }
</script>

<svelte:window onclick={closeOutside} onkeydown={(e) => e.key === 'Escape' && (menuOpen = false)} />

<svelte:head>
  <title>{s.store.name}</title>
  <meta name="description" content={onlineOnly(s) ? `${s.store.name}: an online boutique${s.store.city ? ` from ${s.store.city}${s.store.state ? `, ${s.store.state}` : ''}` : ''}, shipped to your door.` : `${s.store.name} — ${fullAddress(s)}`} />
  {#if s.store.icon}<link rel="icon" type="image/png" href={s.store.icon} />{/if}
  {@html themeTag}
</svelte:head>

<SvgDefs />
{#if data.admin}
  {@render children()}
{:else}
<a class="visually-hidden" href="#main">Skip to content</a>
{#if data.testMode}
  <div class="testbar" role="note"><b>Preview / test mode.</b> No real payments are taken.{#if data.hasSamples}{' Sample purses shown.'}{/if}</div>
{/if}
<header class="top">
  <div class="wrap">
    {#if lockup}
      <a class="brand lockup" href="/" aria-label={s.store.name}><Lockup {lockup} /></a>
    {:else if s.store.logo}
      <a class="brand has-logo" href="/"><img class="brand-logo" class:wide={s.store.logo_wide} src={s.store.logo} alt={s.store.name} /></a>
    {:else}
      <a class="brand" href="/"
        ><svg class="bow" aria-hidden="true"><use href="#{motif(s)}" /></svg><span
          ><span class="script gold">{s.store.short_name || s.store.name}</span>{#if s.store.tagline}<small>{s.store.tagline}</small>{/if}</span
        ></a
      >
    {/if}
    <nav aria-label="Main">
      <details class="shopmenu" bind:this={menu} bind:open={menuOpen} onfocusout={closeWhenFocusLeaves}>
        <summary>Shop the Store</summary>
        <div class="menupanel" role="presentation" onclick={() => (menuOpen = false)}>
          <a href="/#shop">Shop all</a>
          {#each data.styles as c (c.slug)}<a href="/?cat={c.slug}#shop">{c.name}</a>{/each}
          {#if s.store.gift_cards_on}<a href="/gift-cards">Digital gift cards</a>{/if}
          <span class="narrow-links">
            {#if s.about.enabled}<a href="/#about">About</a>{:else if partShown(s, 'how')}<a href="/#how">How it works</a>{/if}
            <a href="/#visit">{onlineOnly(s) ? 'Contact us' : 'Visit us'}</a>
          </span>
        </div>
      </details>
      {#if s.about.enabled}<a href="/#about">About</a>{:else if partShown(s, 'how')}<a href="/#how">How it works</a>{/if}
      <a href="/#visit">{onlineOnly(s) ? 'Contact us' : 'Visit us'}</a>
      <a class="bagbtn" href="/bag" aria-label={`Your bag, ${bagCount} ${bagCount === 1 ? 'item' : 'items'}`}>Bag <span id="count">{bagCount}</span></a>
    </nav>
  </div>
</header>
<div class="leo strip" aria-hidden="true"></div>
<main id="main">
  {@render children()}
</main>
<div class="leo strip" aria-hidden="true"></div>
<footer>
  <div class="wrap">
    {#if lockup}<div class="lockup stacked"><Lockup {lockup} /></div>
    {:else if footLogo}<img class="foot-logo" src={footLogo} alt={s.store.name} loading="lazy" />
    {/if}{#if page.url.pathname !== '/'}<div class="footsignup"><EmailSignup tone="dark" source="footer" /></div>{/if}{onlineOnly(s) ? `Online boutique${s.store.city ? ` · ${s.store.city}${s.store.state ? `, ${s.store.state}` : ''}` : ''}` : fullAddress(s)}{#if s.store.phone}<br /><a class="foot-phone" href={telHref(s)}>{s.store.phone}</a>{/if}<br />{#if s.store.facebook_url}<a
        href={s.store.facebook_url}
        target="_blank"
        rel="noopener">Facebook</a
      > · {/if}{#if s.store.gift_cards_on}<a href="/gift-cards">Gift cards</a>{' · '}{/if}<a href="/shipping">Taxes &amp; shipping</a> · <a href="/policies">Store policies</a> · Website by HoggBuilt
  </div>
</footer>
{/if}
