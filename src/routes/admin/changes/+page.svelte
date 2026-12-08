<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { STORE_TIME_ZONE } from '$lib/dates';
  import type { ActionData, PageData } from './$types';

  const SHOWN_LINES = 3;
  let { data, form }: { data: PageData; form: ActionData } = $props();
  const when = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: STORE_TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
</script>

<h1>Recent changes</h1>
<p class="help">Everything changed on your store, here or by Muse, newest first. Undo puts back exactly what was there before.</p>
<Toast result={form} back="/admin/changes" />

{#if data.changes.length === 0}
  <p class="help">No changes yet.</p>
{:else}
  <ul class="rows changes">
    {#each data.changes as c (c.id)}
      <li>
        <div class="grow">
          <div class="namerow"><span class="title">{c.what}</span>{#if c.undone}<span class="pill">Undone</span>{/if}</div>
          <div class="meta">{when(c.when)}</div>
          {#each c.changed.slice(0, SHOWN_LINES) as line}<div class="meta">{line}</div>{/each}
          {#if c.changed.length > SHOWN_LINES}<div class="meta">and {c.changed.length - SHOWN_LINES} more</div>{/if}
          {#if c.why_not}<div class="meta">{c.why_not}</div>{/if}
          {#if c.can_undo}
            <form class="acts" method="post" action="?/undo" use:enhance={keep}>
              <input type="hidden" name="change_id" value={c.id} />
              <button class="sbtn" type="submit">{c.label}</button>
            </form>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
{/if}
