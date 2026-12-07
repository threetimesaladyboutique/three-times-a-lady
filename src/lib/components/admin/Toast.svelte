<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep } from '$lib/adminForms';
  type Undo = { action: string; fields: Record<string, string>; label?: string };
  type Result = { done?: string; problem?: string; problems?: string[]; change_id?: number | null; undo_label?: string; undo?: Undo; more?: { href: string; label: string } } | null | undefined;
  const STAYS_MS = 9000;
  const UNDO_STAYS_MS = 30000;
  let { result, back }: { result: Result; back: string } = $props();
  let closed = $state.raw<Result>(null);
  const problems = $derived(result?.problems ?? (result?.problem ? [result.problem] : []));
  const undo = $derived<Undo | null>(
    result?.undo ?? (result?.done && result.change_id ? { action: `${back}${back.includes('?') ? '&' : '?'}/undo`, fields: { change_id: String(result.change_id) }, label: result.undo_label } : null),
  );

  $effect(() => {
    const shown = result;
    if (!shown?.done || problems.length > 0) return;
    const timer = setTimeout(() => (closed = shown), undo ? UNDO_STAYS_MS : STAYS_MS);
    return () => clearTimeout(timer);
  });
</script>

{#if result && closed !== result && (result.done || problems.length)}
  <div class="adm-toast" class:bad={problems.length > 0} role={problems.length ? 'alert' : 'status'}>
    <div class="adm-toast-text">
      {#if result.done}<p>{result.done}</p>{/if}
      {#each problems as p}<p>{p}</p>{/each}
    </div>
    {#if result.more}<a class="sbtn" href={result.more.href}>{result.more.label}</a>{/if}
    {#if undo}
      <form method="post" action={undo.action} use:enhance={keep}>
        {#each Object.entries(undo.fields) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
        <button class="sbtn" type="submit">{undo.label ?? 'Undo'}</button>
      </form>
    {/if}
    <button class="sbtn adm-toast-x" type="button" onclick={() => (closed = result)}>OK</button>
  </div>
{/if}
