<script lang="ts">
  import { enhance } from '$app/forms';
  import { telHref } from '$lib/settings';
  import { money, moneyShort } from '$lib/money';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const s = $derived(data.settings);
  const words = $derived(s.store.gift_card_text.trim());
  const v = $derived(form && 'typed' in form ? form.typed : undefined);
  const e = $derived<Record<string, string>>(form && 'errors' in form ? (form.errors as Record<string, string>) : {});
  let picked = $state<string | null>(null);
  const amount = $derived(picked ?? v?.amount ?? String(data.presets[1] / 100));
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
    const first = top.querySelector<HTMLElement>('form [aria-invalid="true"]') ?? top.querySelector<HTMLElement>('.amounts input:checked, [role="alert"]');
    if (!first || !top.querySelector('[role="alert"]')) return;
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
  <title>Digital gift cards | {s.store.name}</title>
  <meta name="description" content={`Buy a ${s.store.name} digital gift card to use on our website.`} />
</svelte:head>

<div class="page" bind:this={top}>
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Digital <span class="script pk">gift cards</span></h2></div>
    <div class="panel gift">
      {#if words}
        {#each words.split(/\n+/) as para}<p>{para}</p>{/each}
      {:else}
        <p>Give the gift of something pretty. Pick an amount and pay, and you get a gift card code right away to print, text or email to them.</p>
        <p>The code is used at checkout on this website. Whatever isn’t spent stays on the card for next time.{#if s.store.phone}{' '}Questions? Call <a href={telHref(s)}>{s.store.phone}</a>.{/if}</p>
      {/if}
    </div>
    {#if s.store.gift_cards_on}
      {#if form && 'payProblem' in form}<div class="notice sorry" role="alert">{form.payProblem}</div>
      {:else if Object.keys(e).length}<div class="notice sorry" role="alert">Please check the highlighted fields below.</div>{/if}
      <form class="panel gift buy" method="post" action="?/buy" novalidate onsubmit={sendOnce}>
        <fieldset>
          <legend>Amount</legend>
          <div class="amounts">
            {#each data.presets as cents}
              <label class="amt"><input type="radio" name="amount" value={String(cents / 100)} checked={amount === String(cents / 100)} onchange={() => (picked = String(cents / 100))} /><span>{moneyShort(cents)}</span></label>
            {/each}
            <label class="amt"><input type="radio" name="amount" value="other" checked={amount === 'other'} onchange={() => (picked = 'other')} /><span>Other</span></label>
          </div>
          <div class="field otheramt">
            <label for="other_amount">Amount in dollars ({moneyShort(data.min)} to {moneyShort(data.max)})</label><input id="other_amount" name="other_amount" inputmode="decimal" defaultValue={v?.other_amount ?? ''} placeholder="40" aria-invalid={e.amount && amount === 'other' ? 'true' : 'false'} aria-describedby={e.amount ? 'amount_problem' : undefined} />
          </div>
          {#if e.amount}<span class="err" id="amount_problem" role="alert">{e.amount}</span>{/if}
        </fieldset>
        <div class="field"><label for="to_name">Who is it for? (optional)</label><input id="to_name" name="to_name" maxlength="80" defaultValue={v?.to_name ?? ''} /></div>
        <div class="field"><label for="message">A note to go with it (optional)</label><textarea id="message" name="message" rows="2" maxlength="300" defaultValue={v?.message ?? ''}></textarea></div>
        <div class="field">
          <label for="customer_name">Your name</label><input id="customer_name" name="customer_name" autocomplete="name" defaultValue={v?.customer_name ?? ''} aria-invalid={e.customer_name ? 'true' : 'false'} aria-describedby={e.customer_name ? 'customer_name_problem' : undefined} />{#if e.customer_name}<span class="err" id="customer_name_problem">{e.customer_name}</span>{/if}
        </div>
        <div class="field">
          <label for="email">Your email</label><input id="email" name="email" type="email" autocomplete="email" inputmode="email" defaultValue={v?.email ?? ''} aria-invalid={e.email ? 'true' : 'false'} aria-describedby={e.email ? 'email_problem' : undefined} /><span class="hint">Your receipt goes here.</span>{#if e.email}<span class="err" id="email_problem">{e.email}</span>{/if}
        </div>
        <div class="field">
          <label for="phone">Your phone</label><input id="phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" defaultValue={v?.phone ?? ''} aria-invalid={e.phone ? 'true' : 'false'} aria-describedby={e.phone ? 'phone_problem' : undefined} />{#if e.phone}<span class="err" id="phone_problem">{e.phone}</span>{/if}
        </div>
        <button class="btn btn-hot" type="submit" style="font-size:18px;min-height:56px;width:100%">Continue to payment</button>
        <p class="smallnote">After you pay, your gift card code shows on the next page. Keep it somewhere safe.</p>
      </form>
      <form class="panel gift" method="post" action="?/balance" use:enhance>
        <h3>Check a balance</h3>
        <div class="field"><label for="code">Gift card code</label><input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="GIFT-XXXX-XXXX-XXXX" defaultValue={form && 'balanceFor' in form ? form.balanceFor : ''} aria-invalid={form && 'balanceProblem' in form ? 'true' : 'false'} aria-describedby={form && 'balanceProblem' in form ? 'balance_problem' : undefined} />{#if form && 'balanceProblem' in form}<span class="err" id="balance_problem" role="alert">{form.balanceProblem}</span>{/if}</div>
        {#if form && 'balance' in form && typeof form.balance === 'number'}<p class="notice" role="status">{form.balanceFor} has <b>{money(form.balance)}</b> left.</p>{/if}
        <button class="btn btn-line" type="submit">Check balance</button>
      </form>
    {:else}
      <div class="panel gift"><p><b>Gift cards are coming soon.</b>{#if s.store.phone}{' '}Call <a href={telHref(s)}>{s.store.phone}</a> to get one now.{/if}</p></div>
    {/if}
  </div>
</div>

<style>
  .gift {
    max-width: 620px;
    margin: 0 auto 18px;
  }
  .gift p {
    margin: 0 0 12px;
  }
  .gift a:not(.btn) {
    color: var(--deep);
    text-decoration: underline;
  }
  .buy fieldset {
    border: 0;
    padding: 0;
    margin: 0 0 14px;
  }
  .buy legend {
    font-weight: 700;
    margin-bottom: 8px;
  }
  .amounts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .amt input {
    position: absolute;
    opacity: 0;
  }
  .amt span {
    display: inline-block;
    min-width: 72px;
    padding: 12px 16px;
    border: 2px solid var(--line, #ddd);
    border-radius: 10px;
    text-align: center;
    font-weight: 700;
    cursor: pointer;
  }
  .amt input:checked + span {
    border-color: var(--hot, #e0218a);
    background: var(--blush, #fde7f2);
  }
  .amt input:focus-visible + span {
    outline: 3px solid var(--deep, #000);
  }
  .gift .field {
    margin-bottom: 14px;
  }
  .buy fieldset:not(:has(input[value='other']:checked)) .otheramt {
    display: none;
  }
  .otheramt {
    margin-top: 10px;
  }
  .buy fieldset > .err {
    display: block;
    margin-top: 8px;
  }
  .gift h3 {
    margin: 0 0 10px;
  }
</style>
