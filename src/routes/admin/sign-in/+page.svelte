<script lang="ts">
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let showing = $state(false);
  let box = $state<HTMLInputElement>();

  $effect(() => {
    if (form?.problem) box?.focus();
  });
</script>

<div class="stack signin">
  <h1>{data.settings.store.name}</h1>
  <p>Sign in to see your orders and change your purses.</p>
  {#if form?.problem}<p class="oops" role="alert">{form.problem}</p>{/if}
  <form method="post" class="stack">
    <div class="field">
      <label for="password">Store password</label>
      <input id="password" name="password" type={showing ? 'text' : 'password'} autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required bind:this={box} />
    </div>
    <label class="check"><input type="checkbox" bind:checked={showing} /> Show the password</label>
    <button class="btn btn-hot" type="submit">Sign in</button>
  </form>
</div>
