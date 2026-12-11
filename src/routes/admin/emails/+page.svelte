<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { people } from '$lib/emailBlast';
  import Composer from './Composer.svelte';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let adds = $state(0);
  const day = (when: string | null) => (when ? new Date(`${when.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const WHERE: Record<string, string> = { owner: 'Added by you', website: 'Website', footer: 'Website', home: 'Website', 'signup-page': 'Website' };
  const going = $derived(data.past.filter((b) => b.status === 'sending' && b.left > 0));
</script>

<div class="headrow">
  <h1>Email list</h1>
</div>
<p class="help">Shoppers sign up on your website to hear about new arrivals and sales. Write to all of them here.</p>

{#if !data.connected}
  <div class="notice" role="status"><span><b>{data.notConnected}</b> Until then, people can still sign up, and you can write drafts and download your list.</span></div>
{/if}

<section class="apanel ecount" aria-label="Your list">
  <p class="ebig"><b>{data.count}</b> {data.count === 1 ? 'person gets' : 'people get'} your emails</p>
  <span class="ecount-acts">
    <a class="sbtn" href="#people">See the list</a>
    <a class="sbtn" href="/admin/emails/list.csv" download>Download the list</a>
  </span>
</section>

{#if going.length}
  <section class="apanel egoing" aria-label="Sending now">
    {#each going as b (b.id)}
      <p><b>“{b.subject}”</b> is going out. {b.progress}</p>
    {/each}
    {#if data.connected}
      <form method="post" action="?/keepSending" use:enhance={keep}><button class="sbtn" type="submit">Keep sending now</button></form>
    {/if}
  </section>
{/if}

<section class="apanel" aria-labelledby="write-head">
  <div class="ehead">
    <h2 id="write-head">Write an email</h2>
    {#if data.draft}
      <span class="ehead-acts">
        <form method="post" action="?/fresh" use:enhance={keep}><button class="sbtn" type="submit">Start a new one</button></form>
        <form method="post" action="?/discard" use:enhance={keep}>
          <input type="hidden" name="id" value={data.draft.id} />
          <button class="sbtn warn" type="submit">Throw this draft away</button>
        </form>
      </span>
    {/if}
  </div>
  {#if data.otherDrafts.length}
    <p class="edrafts">
      Other drafts:
      {#each data.otherDrafts as d (d.id)}
        <a class="sbtn" href="/admin/emails?draft={d.id}">{d.subject || 'No subject yet'}{d.made_by === 'muse' ? ' (from Muse)' : ''}</a>
      {/each}
    </p>
  {/if}
  {#key data.draft?.id ?? 'new'}
    <Composer draft={data.draft} look={data.look} origin={data.origin} count={data.count} cap={data.cap} connected={data.connected} testTo={data.testTo} purses={data.purses} resizing={data.resizing} />
  {/key}
</section>

<section class="apanel" aria-labelledby="past-head">
  <h2 id="past-head">Emails you’ve sent</h2>
  {#if data.past.length === 0}
    <p class="help">Nothing sent yet. Your emails show here with how many people got each one.</p>
  {:else}
    <ul class="epast">
      {#each data.past as b (b.id)}
        <li>
          <span class="epast-what"><b>{b.subject}</b><small>{day(b.sent_at ?? b.started_at)}</small></span>
          <span class="pill" class:ready={b.status === 'sent'} class:paid={b.status === 'sending'}>{b.status === 'sent' ? 'Sent' : b.paused ? 'Paused' : 'Sending'}</span>
          <span class="epast-count">{b.progress}</span>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<section class="apanel" id="people" aria-labelledby="people-head">
  <h2 id="people-head">People on your list</h2>
  {#key adds}
    <form
      class="eadd"
      method="post"
      action="?/add"
      use:enhance={() =>
        async ({ result, update }) => {
          await keep()({ result, update });
          if (result.type === 'success') adds++;
        }}
    >
      <div class="field"><label for="add-email">Add someone by hand</label><input id="add-email" name="email" type="email" placeholder="Their email address" required autocomplete="off" /></div>
      <div class="field"><label for="add-name">First name</label><input id="add-name" name="name" maxlength="60" placeholder="Optional" autocomplete="off" /></div>
      <button class="sbtn hot" type="submit">Add to my list</button>
    </form>
  {/key}
  <p class="help">Only add people who asked to get your emails.</p>

  <form class="findbar" method="get" action="/admin/emails#people">
    <label for="em-q" class="visually-hidden">Find someone</label>
    <input id="em-q" name="q" value={data.q} placeholder="Find by email or name" autocomplete="off" />
    <button class="sbtn" type="submit">Find</button>
    {#if data.q}<a class="sbtn" href="/admin/emails#people">Show all</a>{/if}
  </form>
  {#if data.subscribers.length === 0}
    <p class="help">{data.q ? 'Nobody matches that.' : 'Nobody has signed up yet. The sign-up box is on your website.'}</p>
  {:else}
    <ul class="epeople">
      {#each data.subscribers as p (p.id)}
        <li>
          <span class="epeople-who"><b>{p.email}</b>{#if p.name}<span>{p.name}</span>{/if}</span>
          <small>{WHERE[p.source] ?? 'Website'} · {day(p.created_at)}</small>
          <form method="post" action="?/remove" use:enhance={keep}>
            <input type="hidden" name="id" value={p.id} />
            <button class="sbtn warn" type="submit" aria-label="Remove {p.email}">Remove</button>
          </form>
        </li>
      {/each}
    </ul>
    {#if !data.q && data.count > data.subscribers.length}<p class="help">Showing the newest {data.subscribers.length} of {people(data.count)}. Use Find, or download the list to see everyone.</p>{/if}
  {/if}
</section>

<Toast result={form} back="/admin/emails" />

<style>
  .ecount {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 20px;
    align-items: center;
    justify-content: space-between;
  }
  .ebig {
    margin: 0;
    font-size: 20px;
  }
  .ebig b {
    font-size: 30px;
    margin-right: 4px;
  }
  .ecount-acts,
  .ehead-acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .egoing {
    background: #fff8e6;
    border-color: #ecd9a0;
    display: flex;
    flex-wrap: wrap;
    gap: 10px 20px;
    align-items: center;
    justify-content: space-between;
  }
  .egoing p {
    margin: 0;
  }
  .ehead {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  .ehead h2 {
    margin: 0;
  }
  .edrafts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin: 0 0 14px;
  }
  .epast,
  .epeople {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .epast li {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) auto minmax(0, 1.6fr);
    gap: 6px 16px;
    align-items: center;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
  }
  .epast li:last-child,
  .epeople li:last-child {
    border-bottom: 0;
  }
  .epast-what {
    display: grid;
    min-width: 0;
  }
  .epast-what b,
  .epeople-who b {
    overflow-wrap: anywhere;
  }
  .epast small,
  .epeople small {
    color: var(--mute);
    font-size: 14px;
  }
  .eadd {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto;
    gap: 12px;
    align-items: end;
    max-width: 760px;
    margin-bottom: 6px;
  }
  .epeople li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 6px 16px;
    align-items: center;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
  }
  .epeople-who {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    min-width: 0;
  }
  .epeople form {
    margin: 0;
  }
  .epeople .sbtn {
    min-height: 38px;
    padding: 6px 12px;
  }
  @media (max-width: 700px) {
    .epast li {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .epast-count {
      grid-column: 1 / -1;
    }
    .eadd {
      grid-template-columns: 1fr;
    }
    .epeople li {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .epeople small {
      grid-column: 1;
      grid-row: 2;
    }
    .epeople form {
      grid-row: 1 / span 2;
      grid-column: 2;
    }
  }
</style>
