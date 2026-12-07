<script lang="ts">
  import { page } from '$app/state';
</script>

<h1>{page.status === 404 ? 'That page isn’t here' : 'Something went wrong'}</h1>
<p>{page.status === 404 ? 'It may have been removed, or the link is old.' : 'Nothing was lost. Please go back and try again.'}</p>
<p class="acts">
  <a class="sbtn hot" href="/admin/purses">Back to purses</a>
  <a class="sbtn" href="/admin">Back to orders</a>
</p>
