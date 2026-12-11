<script lang="ts">
  import { money } from '$lib/money';
  import { photoSrc } from '$lib/photos';

  type Line = { name: string; photo: string | null; qty: number; line: number };
  let { lines, total, resizing, shipping = null, taxLater = false }: { lines: Line[]; total: number; resizing: boolean; shipping?: number | null; taxLater?: boolean } = $props();
</script>

<div class="panel">
  <h2 style="font-size:26px">Your order</h2>
  <ul class="oitems">
    {#each lines as l}
      <li>
        {#if l.photo}<img src={photoSrc(l.photo, 'thumb', resizing)} alt="" />{:else}<span></span>{/if}<span>{l.name}{#if l.qty > 1}&nbsp;× {l.qty}{/if}</span><span
          >{money(l.line)}</span
        >
      </li>
    {/each}
  </ul>
  {#if shipping === null}
    <div class="sumrow"><span>Store pickup</span><span>Free</span></div>
  {:else}
    <div class="sumrow"><span>Shipping</span><span>{shipping > 0 ? money(shipping) : 'Free'}</span></div>
  {/if}
  {#if taxLater}<div class="sumrow later"><span>Sales tax</span><span>{shipping === null ? 'Added on the next step' : 'Figured from your address'}</span></div>{/if}
  <div class="sumrow total"><span>{taxLater ? 'Total before tax' : 'Total'}</span><span>{money(total + (shipping ?? 0))}</span></div>
</div>
