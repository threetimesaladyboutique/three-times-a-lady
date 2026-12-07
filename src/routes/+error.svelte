<script lang="ts">
  import { page } from '$app/state';
  const inManager = $derived(page.url.pathname.startsWith('/admin'));
</script>

<div class="page">
  <div class="wrap">
    <div class="panel" style="text-align:center">
      <h2>{page.status === 404 ? 'Not here' : 'Something went wrong'}</h2>
      <p>{page.error?.message ?? 'Please try again.'}</p>
      {#if inManager}
        <a class="btn btn-hot" href="/admin">Back to the store manager</a>
      {:else}
        <a class="btn btn-hot" href="/#shop">Shop purses</a>
      {/if}
    </div>
  </div>
</div>
