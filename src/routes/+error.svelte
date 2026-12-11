<script lang="ts">
  import { page } from '$app/state';
  const inManager = $derived(page.url.pathname.startsWith('/admin'));
  const message = $derived(page.status === 404 && (!page.error?.message || page.error.message === 'Not Found') ? 'We couldn’t find that page.' : (page.error?.message ?? 'Please try again.'));
</script>

<div class="page">
  <div class="wrap">
    <div class="panel" style="text-align:center">
      <h2>{page.status === 404 ? 'Not here' : 'Something went wrong'}</h2>
      <p>{message}</p>
      {#if inManager}
        <a class="btn btn-hot" href="/admin">Back to the store manager</a>
      {:else}
        <a class="btn btn-hot" href="/#shop">Shop the store</a>
      {/if}
    </div>
  </div>
</div>
