<script lang="ts">
  import { fullAddress, leadTime, pickupOffered, shippingOffered, telHref } from '$lib/settings';
  import { money } from '$lib/money';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const s = $derived(data.settings);
  const f = $derived(s.fulfillment);
  const lead = $derived(leadTime(s));
  const taxes = $derived(s.policies.taxes.trim());
  const saysTheSame = (para: string) => /sales tax/i.test(para) && /(added|charged|collected|figured|based)/i.test(para) && !/\d/.test(para) && para.length < 220;
  const ownerTaxNote = $derived(taxes.split(/\n+/).filter((para) => para.trim() && !(s.fulfillment.collect_sales_tax && saysTheSame(para))));
</script>

<svelte:head>
  <title>Taxes and shipping | {s.store.name}</title>
  <meta name="description" content={`Shipping prices, delivery times and sales tax at ${s.store.name}.`} />
</svelte:head>

<div class="page">
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Taxes <span class="script pk">&amp;</span> shipping</h2></div>
    <div class="panel policy" id="shipping">
      <h3>Shipping</h3>
      {#if shippingOffered(s)}
        <p>
          <b>{money(Math.round(f.shipping_price * 100))} per order</b>{f.free_shipping_over > 0 ? `, and free on orders of ${money(Math.round(f.free_shipping_over * 100))} or more` : ''}. One flat price, no matter how many things you order.
        </p>
        {#if lead}<p>Your order arrives in about {lead}.</p>{/if}
        {#if f.shipping_note}<p>{f.shipping_note}</p>{/if}
      {:else}
        <p>We aren’t shipping online orders right now.{#if s.store.phone}{' '}Call <a href={telHref(s)}>{s.store.phone}</a> and we’ll help.{/if}</p>
      {/if}
      {#if pickupOffered(s)}
        <p><b>Store pickup is free.</b> Pick it up at {fullAddress(s)}. We let you know when it is ready.</p>
      {/if}
    </div>
    <div class="panel policy" id="taxes">
      <h3>Sales tax</h3>
      {#if s.fulfillment.collect_sales_tax}
        <p>Arkansas sales tax is added before you pay. It is figured from the address we ship to: the state rate plus that county’s and city’s rates.{#if pickupOffered(s)}{' '}Store pickup orders pay the rate at our shop.{/if}</p>
        <p>Orders shipped outside Arkansas have no sales tax added.</p>
      {/if}
      {#if ownerTaxNote.length}
        {#each ownerTaxNote as para}<p>{para}</p>{/each}
      {:else if !s.fulfillment.collect_sales_tax && !taxes}
        <p>Questions about sales tax on your order? {#if s.store.phone}Call the store at <a href={telHref(s)}>{s.store.phone}</a> and we will help.{:else}Ask at the store and we will help.{/if}</p>
      {/if}
    </div>
    <p style="text-align:center;margin-top:18px"><a class="btn btn-hot" href="/#shop">Shop the store</a></p>
  </div>
</div>

<style>
  .policy {
    margin-bottom: 14px;
  }
  .policy h3 {
    margin: 0 0 8px;
    font-size: 19px;
  }
  .policy p {
    margin: 0 0 8px;
  }
  .policy a {
    color: var(--deep);
    text-decoration: underline;
  }
</style>
