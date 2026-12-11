<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { money } from '$lib/money';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let makes = $state(0);
  const day = (when: string) => new Date(`${when.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const made = $derived(form && 'made' in form && form.made ? form.made : '');
  let asking = $state<number | null>(null);
  let copied = $state('');
  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      copied = code;
      setTimeout(() => copied === code && (copied = ''), 2000);
    } catch {
      const shown = document.querySelector('.gmade .gcode');
      if (shown) getSelection()?.selectAllChildren(shown);
    }
  }
  const left = $derived(data.cards.filter((c) => c.status === 'active').reduce((n, c) => n + c.balance_cents, 0));
</script>

<div class="headrow">
  <h1>Gift cards</h1>
</div>
<p class="help">Every gift card sold on your website, and any you make here. Shoppers type the code at checkout and the balance comes off their total.</p>
<p class="gleft">Still to be spent: <b>{money(left)}</b></p>

<section class="apanel">
  <h2>Make a gift card</h2>
  <p class="help">For a prize, to make something right, or for a customer’s old in-store gift card. It works right away. No money is charged.</p>
  {#key makes}
    <form
      class="gmake"
      method="post"
      action="?/make"
      use:enhance={() =>
        async ({ result, update }) => {
          await keep()({ result, update });
          if (result.type === 'success') makes++;
        }}
    >
      <div class="field"><label for="gc-amount">Amount in dollars</label><input id="gc-amount" name="amount" inputmode="decimal" placeholder="50" required autocomplete="off" /></div>
      <div class="field"><label for="gc-to">Who it’s for</label><input id="gc-to" name="to_name" maxlength="80" placeholder="Optional" autocomplete="off" /></div>
      <div class="field"><label for="gc-note">Note to yourself</label><input id="gc-note" name="note" maxlength="300" placeholder="Optional. Only you see it." autocomplete="off" /></div>
      <button class="btn btn-hot" type="submit">Make gift card</button>
    </form>
  {/key}
  {#if made}
    <div class="gmade" role="status">
      <div>
        <div class="gmade-label">New gift card code</div>
        <b class="gcode">{made}</b>
        <div class="gmade-hint">Give this code to them. They type it at checkout.</div>
      </div>
      <button class="sbtn hot" type="button" onclick={() => copyCode(made)}>{copied === made ? 'Copied' : 'Copy code'}</button>
    </div>
  {/if}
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
        {@const cancelled = c.status === 'void'}
        {@const usedUp = !cancelled && c.balance_cents === 0}
        <li class:off={cancelled}>
          <b class="gcode">{c.code}</b>
          <span class="gbal">{money(c.balance_cents)}{cancelled ? '' : ' left'} <small>of {money(c.amount_cents)}</small></span>
          <div class="gwho">
            {#if c.order_id}Bought {day(c.created_at)} by {c.bought_by} ({c.bought_email}){:else}Made here {day(c.created_at)}{/if}{#if c.to_name}{' · '}For {c.to_name}{/if}
            {#if c.note}<br /><i>{c.note}</i>{/if}
            {#if cancelled}<br />{/if}{#if cancelled}{c.void_reason === 'Voided by the store.' || !c.void_reason ? 'Cancelled by you.' : c.void_reason.startsWith('Cancelled') ? c.void_reason : `Cancelled: ${c.void_reason}`}{/if}
          </div>
          <div class="gact">
            {#if cancelled}
              <span class="gtag">Cancelled</span>
            {:else if usedUp}
              <span class="gtag done">Used up</span>
            {:else if asking !== c.id}
              <button class="sbtn warn" type="button" onclick={() => (asking = c.id)}>Cancel card</button>
            {/if}
          </div>
          {#if c.uses.length}
            <ul class="guses">
              {#each c.uses as u}
                <li>{u.released_at ? 'Put back from' : 'Used on'} order <a href="/admin?show=all#order-{u.order_number}">{u.order_number}</a>: {money(u.amount_cents)}{u.order_status === 'pending_payment' && !u.released_at ? ' (held, not paid yet)' : ''}</li>
              {/each}
            </ul>
          {/if}
          {#if asking === c.id && !cancelled && !usedUp}
            <form
              class="gconfirm"
              method="post"
              action="?/void"
              use:enhance={() =>
                async ({ result, update }) => {
                  await keep()({ result, update });
                  if (result.type === 'success') asking = null;
                }}
            >
              <input type="hidden" name="code" value={c.code} />
              <p><b>Cancel this card?</b> It has {money(c.balance_cents)} left. It can’t be used after this.</p>
              <label class="visually-hidden" for="why-{c.id}">Why (optional)</label>
              <input id="why-{c.id}" name="reason" maxlength="300" placeholder="Why? (optional)" autocomplete="off" />
              <button class="sbtn warn" type="submit">Yes, cancel it</button>
              <button class="sbtn" type="button" onclick={() => (asking = null)}>Keep it</button>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<Toast result={form} back="/admin/gift-cards" />

<style>
  .gleft {
    font-size: 18px;
    margin: 0 0 16px;
  }
  .gmake {
    display: grid;
    gap: 14px;
    max-width: 560px;
  }
  .gmade {
    display: flex;
    flex-wrap: wrap;
    gap: 12px 20px;
    align-items: center;
    justify-content: space-between;
    margin-top: 16px;
    padding: 14px 18px;
    border: 2px solid var(--hot, #e0177c);
    border-radius: 14px;
    background: var(--blush, #fde6f1);
  }
  .gmade-label {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--mute, #666);
  }
  .gmade .gcode {
    display: block;
    font-size: 28px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .gmade-hint {
    font-size: 15px;
    color: var(--mute, #666);
  }
  .gsearch {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
    max-width: 560px;
  }
  .gsearch input {
    flex: 1 1 180px;
    min-width: 0;
    min-height: 44px;
    padding: 8px 12px;
    border: 1.5px solid #d9c2cc;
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
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 12px;
    align-items: center;
  }
  .glist > li.off > :not(.gact) {
    opacity: 0.6;
  }
  .gcode {
    font-family: ui-monospace, Menlo, Consolas, monospace;
    user-select: all;
  }
  .glist .gcode {
    grid-column: 1;
    font-size: 17px;
    overflow-wrap: anywhere;
  }
  .gbal,
  .gwho,
  .guses {
    grid-column: 1;
  }
  .gbal small {
    color: var(--mute, #666);
  }
  .gact {
    grid-column: 2;
    grid-row: 1 / span 2;
    justify-self: end;
    align-self: start;
  }
  .gtag {
    display: inline-block;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 3px 9px;
    border-radius: 999px;
    background: #fde2e7;
    color: #9b1239;
    white-space: nowrap;
  }
  .gtag.done {
    background: #f2e8ec;
    color: #5d4a53;
  }
  .gwho,
  .guses {
    font-size: 15px;
    color: var(--mute, #555);
  }
  .guses {
    margin: 0;
    padding-left: 18px;
  }
  .gconfirm {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin: 6px 0 0;
    padding: 12px 14px;
    border: 1px solid #e7a0b4;
    border-radius: 12px;
    background: #fff5f7;
  }
  .gconfirm p {
    flex: 1 1 100%;
    margin: 0;
  }
  .gconfirm input[name='reason'] {
    flex: 1 1 200px;
    min-width: 0;
    min-height: 44px;
    padding: 8px 12px;
    border: 1.5px solid #d9c2cc;
    border-radius: 10px;
    font: inherit;
    background: #fff;
  }
  @media (min-width: 1200px) {
    .gmake {
      grid-template-columns: 170px minmax(0, 1fr) minmax(0, 1.3fr) auto;
      align-items: end;
      max-width: none;
    }
    .glist > li {
      grid-template-columns: 200px 170px minmax(0, 1fr) 130px;
      gap: 4px 16px;
      align-items: start;
    }
    .glist .gcode,
    .gbal,
    .gwho {
      grid-row: 1;
    }
    .gact {
      grid-row: 1 / span 2;
    }
    .gbal {
      grid-column: 2;
    }
    .gwho {
      grid-column: 3;
    }
    .gact {
      grid-column: 4;
    }
    .guses {
      grid-column: 3;
    }
  }
</style>
