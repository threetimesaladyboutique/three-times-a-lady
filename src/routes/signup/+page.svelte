<script lang="ts">
  import EmailSignup from '$lib/components/EmailSignup.svelte';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  const s = $derived(data.settings);
  const joined = $derived(form && 'joined' in form && form.joined);
  const typed = $derived(form && 'problem' in form ? form : null);
</script>

<svelte:head>
  <title>Join our email list | {s.store.name}</title>
  <meta name="description" content={`Hear about new arrivals and sales from ${s.store.name}.`} />
</svelte:head>

<div class="page">
  <div class="wrap">
    <div class="head" style="margin-bottom:18px"><h2>Join our <span class="script pk">email list</span></h2></div>
    <div class="panel">
      {#if joined}
        <p class="thanks" role="status"><b>You’re on the list. Thank you!</b></p>
        <p>We’ll email you when new arrivals come in and when there’s a sale.</p>
        <p style="margin-bottom:0"><a class="btn btn-hot" href="/">Back to the shop</a></p>
      {:else}
        <EmailSignup heading="" text="Hear about new arrivals and sales first. You can unsubscribe any time." source="signup-page" email={typed?.email ?? ''} name={typed?.name ?? ''} problem={typed?.problem ?? ''} />
      {/if}
    </div>
  </div>
</div>

<style>
  .thanks {
    font-size: 22px;
    margin: 0 0 8px;
  }
  .panel :global(.es) {
    margin: 0;
  }
</style>
