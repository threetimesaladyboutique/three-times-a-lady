<script lang="ts">
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const s = $derived(data.settings);
  const view = $derived(form?.did ?? data.state);
</script>

<svelte:head>
  <title>Unsubscribe | {s.store.name}</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="page">
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Email <span class="script pk">list</span></h2></div>
    <div class="panel unsub">
      {#if view === 'ask'}
        <h3>Stop emails from {s.store.name}?</h3>
        <p>We’ll stop sending new arrivals and sales to <b>{data.email}</b>.</p>
        <form method="post" action="?/stop&t={data.t}">
          <button class="btn btn-hot" type="submit">Yes, unsubscribe me</button>
        </form>
        <p class="smallnote"><a href="/">No, keep me on the list</a></p>
      {:else if view === 'stopped'}
        <h3 role="status">You’re unsubscribed.</h3>
        <p>We won’t send any more emails to <b>{data.email}</b>. Emails about an order you placed still come through.</p>
        <form method="post" action="?/back&t={data.t}">
          <button class="btn btn-line" type="submit">I changed my mind, sign me back up</button>
        </form>
      {:else if view === 'back'}
        <h3 role="status">You’re back on the list.</h3>
        <p>We’ll keep sending new arrivals and sales to <b>{data.email}</b>.</p>
        <p style="margin-bottom:0"><a class="btn btn-hot" href="/">Back to the shop</a></p>
      {:else if view === 'preview'}
        <h3>This is the unsubscribe page</h3>
        <p>You opened it from a test email. In the real email, this link lets each person stop their own emails with one tap.</p>
      {:else}
        <h3>That link didn’t work</h3>
        <p>Please use the Unsubscribe link at the bottom of the newest email we sent you.{#if s.store.phone}{' '}Or call us at {s.store.phone} and we’ll take you off the list.{/if}</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .unsub {
    max-width: 620px;
  }
  .unsub h3 {
    margin: 0 0 8px;
    font-size: 24px;
  }
  .unsub form {
    margin: 14px 0 0;
  }
  .unsub .btn {
    cursor: pointer;
    font: inherit;
    font-weight: 600;
  }
</style>
