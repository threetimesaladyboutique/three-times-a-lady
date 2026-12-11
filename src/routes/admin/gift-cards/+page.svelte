<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { money } from '$lib/money';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let makes = $state(0);
  const day = (when: string) => new Date(`${when.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const left = $derived(data.cards.filter((c) => c.status === 'active').reduce((n, c) => n + c.balance_cents, 0));
</script>

<div class="headrow">
  <h1>Gift cards</h1>
</div>
<p class="help">Every gift card sold on your website, and any you make here. Shoppers type the code at checkout and the balance comes off their total. Unspent gift card balances: <b>{money(left)}</b>.</p>

<section class="apanel narrow">
  <h2>Make a gift card</h2>
  <p class="help">For a prize, a make-good, or a customer’s old in-store gift card. It works right away. No money is charged.</p>
  {#key makes}
    <form
      class="stack"
      method="post"
      action="?/make"
      use:enhance={() =>
        async ({ result, update }) => {
          await keep()({ result, update });
          if (result.type === 'success') makes++;
        }}
    >
      <div class="field"><label for="gc-amount">Amount in dollars</label><input id="gc-amount" name="amount" inputmode="decimal" placeholder="50" required autocomplete="off" /></div>
      <div class="field"><label for="gc-to">Who it’s for <span class="hint">(optional)</span></label><input id="gc-to" name="to_name" maxlength="80" autocomplete="off" /></div>
      <div class="field"><label for="gc-note">Note to yourself <span class="hint">(optional, only you see it)</span></label><input id="gc-note" name="note" maxlength="300" autocomplete="off" /></div>
      <button class="btn btn-hot" type="submit">Make gift card</button>
    </form>
  {/key}
  {#if form && 'made' in form && form.made}<p class="notice" role="status">New code: <b class="gcode">{form.made}</b>. Give this code to them.</p>{/if}
</section>

<section class="apanel">
  <h2>All gift cards</h2>
  <form class="gsearch" method="get">
    <label for="gc-q" class="visually-hidden">Find a gift card</label>
    <input id="gc-q" name="q" value={data.q} placeholder="Code, name or email" autocomplete="off" />
    <button class="sbtn" type="submit">Find</button>
    {#if data.q}<a class="sbtn" href="/admin/gift-cards">Show all</a>{/if}
  </form>
  {#if data.cards.length === 0}
    <p class="help">{data.q ? 'No gift cards match that.' : 'No gift cards yet.'}</p>
  {:else}
    <ul class="glist">
      {#each data.cards as c (c.id)}
        <li class:void={c.status === 'void'}>
          <div class="gtop">
            <b class="gcode">{c.code}</b>
            <span class="gbal">{money(c.balance_cents)} left <small>of {money(c.amount_cents)}</small></span>
            {#if c.status === 'void'}<span class="gtag">Voided</span>{/if}
          </div>
          <div class="gwho">
            {#if c.order_id}Bought {day(c.created_at)} by {c.bought_by} ({c.bought_email}){:else}Made here {day(c.created_at)}{/if}{#if c.to_name}{' · '}For {c.to_name}{/if}
            {#if c.note}<br /><i>{c.note}</i>{/if}
            {#if c.status === 'void'}<br />Voided: {c.void_reason}{/if}
          </div>
          {#if c.uses.length}
            <ul class="guses">
              {#each c.uses as u}
                <li>{u.released_at ? 'Put back from' : 'Used on'} order {u.order_number}: {money(u.amount_cents)}{u.order_status === 'pending_payment' && !u.released_at ? ' (held, not paid yet)' : ''}</li>
              {/each}
            </ul>
          {/if}
          {#if c.status === 'active'}
            <form
              class="gvoid"
              method="post"
              action="?/void"
              use:enhance={({ cancel, formData }) => {
                const why = prompt(`Void ${c.code}? It can’t be used after this. Why? (optional)`, '');
                if (why === null) cancel();
                else formData.set('reason', why);
                return keep();
              }}
            >
              <input type="hidden" name="code" value={c.code} />
              <button class="sbtn warn" type="submit">Void</button>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<Toast result={form} back="/admin/gift-cards" />

<style>
  .gsearch {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
  }
  .gsearch input {
    flex: 1;
    min-height: 44px;
    padding: 8px 12px;
    border: 1px solid var(--line, #ddd);
    border-radius: 10px;
    font: inherit;
  }
  .glist {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .glist > li {
    border-top: 1px solid var(--line, #eee);
    padding: 12px 0;
    display: grid;
    gap: 4px;
  }
  .glist > li.void {
    opacity: 0.6;
  }
  .gtop {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: baseline;
  }
  .gcode {
    font-family: ui-monospace, Menlo, Consolas, monospace;
    user-select: all;
  }
  .gbal small {
    color: var(--mute, #666);
  }
  .gtag {
    background: #000;
    color: #fff;
    border-radius: 999px;
    padding: 1px 10px;
    font-size: 13px;
  }
  .gwho,
  .guses {
    font-size: 14px;
    color: var(--mute, #555);
  }
  .guses {
    margin: 0;
    padding-left: 18px;
  }
  .gvoid {
    justify-self: start;
  }
</style>
