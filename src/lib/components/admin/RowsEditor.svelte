<script lang="ts">
  import { untrack } from 'svelte';

  type Column = { name: string; label: string; type?: 'text' | 'date'; placeholder?: string; maxlength?: number };
  let { rows, columns, addLabel, what }: { rows: Record<string, string>[]; columns: [Column, Column]; addLabel: string; what: string } = $props();
  const blank = () => Object.fromEntries(columns.map((c) => [c.name, '']));
  let list = $state(untrack(() => (rows.length ? rows.map((r) => ({ ...r })) : [blank()])));
</script>

<ul class="editrows">
  {#each list as row, i (row)}
    <li>
      {#each columns as c (c.name)}
        <label>
          <span>{c.label}</span>
          <input name={c.name} type={c.type ?? 'text'} bind:value={row[c.name]} placeholder={c.placeholder} maxlength={c.maxlength} />
        </label>
      {/each}
      <button class="sbtn" type="button" aria-label="Remove {what} {i + 1}" onclick={() => list.splice(i, 1)}>Remove</button>
    </li>
  {/each}
</ul>
<p><button class="sbtn" type="button" onclick={() => list.push(blank())}>{addLabel}</button></p>
