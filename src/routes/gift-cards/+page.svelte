<script lang="ts">
  import { telHref } from '$lib/settings';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const s = $derived(data.settings);
  const link = $derived(s.store.gift_card_url.trim());
  const words = $derived(s.store.gift_card_text.trim());
</script>

<svelte:head>
  <title>Digital gift cards | {s.store.name}</title>
  <meta name="description" content={`Send a ${s.store.name} digital gift card by email.`} />
</svelte:head>

<div class="page">
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Digital <span class="script pk">gift cards</span></h2></div>
    <div class="panel gift">
      {#if words}
        {#each words.split(/\n+/) as para}<p>{para}</p>{/each}
      {:else}
        <p>Give the gift of something pretty. Pick an amount, add a note, and the gift card is emailed right away, to you or straight to them.</p>
        <p>Gift cards can be used in the shop.{#if s.store.phone}{' '}Questions? Call <a href={telHref(s)}>{s.store.phone}</a>.{/if}</p>
      {/if}
      {#if link}
        <a class="btn btn-hot" href={link} target="_blank" rel="noopener">Buy a digital gift card</a>
        <p class="smallnote">Opens our secure gift card page from Square.</p>
      {:else}
        <p><b>Gift cards are coming soon.</b>{#if s.store.phone}{' '}Call <a href={telHref(s)}>{s.store.phone}</a> to get one now.{/if}</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .gift {
    max-width: 620px;
    margin: 0 auto;
    text-align: center;
  }
  .gift p {
    margin: 0 0 12px;
  }
  .gift a:not(.btn) {
    color: var(--deep);
    text-decoration: underline;
  }
  .gift .btn {
    margin-top: 8px;
  }
</style>
