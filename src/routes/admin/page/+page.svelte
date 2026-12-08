<script lang="ts">
  import Sortable from 'sortablejs';
  import { onMount, untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { beforeNavigate } from '$app/navigation';
  import { keep, settle } from '$lib/adminForms';
  import PhotoPicker from '$lib/components/admin/PhotoPicker.svelte';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { carryEdits, draftChanges, PART_EDITORS, type Column, type Field } from '$lib/pageEditor';
  import { CAN_HIDE, LAYOUT_HIDEABLE, PAGE_PARTS, PART_NAMES, TOP_PART, type PagePart } from '$lib/pageLayout';
  import { PREVIEW_URL, type EditorMessage, type PageDraft, type PreviewMessage } from '$lib/pagePreview';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let base = $state.raw<PageDraft>(untrack(() => data.saved));
  let draft = $state<PageDraft>(untrack(() => copy(data.saved)));
  let selected = $state<PagePart>(TOP_PART);
  let screen = $state<'computer' | 'phone'>('computer');
  let frame = $state<HTMLIFrameElement>();
  let list = $state<HTMLOListElement>();
  let viewWidth = $state(0);
  let photoSends = $state(0);
  let saving = $state(false);

  $effect.pre(() => {
    const now = data.saved;
    untrack(() => {
      if (now === base) return;
      draft = carryEdits($state.snapshot(draft) as PageDraft, base, now);
      base = now;
    });
  });

  const changes = $derived(draftChanges(base, draft));
  const dirty = $derived(Object.keys(changes).length > 0);
  const order = $derived((draft.layout.order as PagePart[]).filter((part) => (PAGE_PARTS as readonly string[]).includes(part)));
  const movable = $derived(order.filter((part) => part !== TOP_PART));
  const hidden = $derived(draft.layout.hidden as string[]);
  const shown = (part: PagePart) => (part === 'about' ? draft.about.enabled === true : !hidden.includes(part));
  const editor = $derived(PART_EDITORS[selected]);
  const stamp = $derived(`${data.photos.home}|${data.photos.about}`);
  const scale = $derived(screen === 'computer' ? Math.min(1, viewWidth / 1280) : Math.min(1, viewWidth / 390));

  function toggle(part: PagePart) {
    if (part === 'about') draft.about.enabled = !shown(part);
    else draft.layout.hidden = shown(part) ? LAYOUT_HIDEABLE.filter((p) => p === part || hidden.includes(p)) : hidden.filter((p) => p !== part);
    selected = part;
  }

  function place(from: number, to: number) {
    const next = [...movable];
    const [part] = next.splice(from, 1);
    next.splice(to, 0, part);
    draft.layout.order = [TOP_PART, ...next];
    selected = part;
  }

  const text = (f: Field) => String(draft[f.at][f.key] ?? '');
  const setText = (f: Field, value: string) => (draft[f.at][f.key] = value);
  const items = (f: Field) => draft[f.at][f.key] as string[];
  const rows = (f: Field) => draft[f.at][f.key] as Record<string, string>[];
  const blankRow = (columns: readonly Column[]) => Object.fromEntries(columns.map((c) => [c.name, c.choices ? c.choices[0][0] : '']));

  function send() {
    const message: EditorMessage = { type: 'page-draft', draft: $state.snapshot(draft) as PageDraft, focus: shown(selected) ? selected : null };
    frame?.contentWindow?.postMessage(message, location.origin);
  }

  $effect(() => {
    void JSON.stringify(draft);
    void selected;
    send();
  });

  onMount(() => {
    const heard = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame?.contentWindow) return;
      const message = e.data as PreviewMessage | null;
      if (message?.type === 'page-ready') send();
      if (message?.type === 'page-part' && (PAGE_PARTS as readonly string[]).includes(message.part)) selected = message.part;
    };
    const leaving = (e: BeforeUnloadEvent) => {
      if (dirty && !saving) e.preventDefault();
    };
    window.addEventListener('message', heard);
    window.addEventListener('beforeunload', leaving);
    return () => {
      window.removeEventListener('message', heard);
      window.removeEventListener('beforeunload', leaving);
    };
  });

  beforeNavigate((navigation) => {
    if (dirty && !saving && navigation.type !== 'leave' && !confirm('You have changes that aren’t saved. Leave without saving?')) navigation.cancel();
  });

  $effect(() => {
    if (!list) return;
    const sortable = Sortable.create(list, {
      handle: '.grip',
      animation: 150,
      forceFallback: true,
      fallbackTolerance: 3,
      ghostClass: 'drag-ghost',
      chosenClass: 'drag-chosen',
      onEnd(evt) {
        const { item, from, oldIndex, newIndex } = evt;
        if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return;
        from.removeChild(item);
        from.insertBefore(item, from.children[oldIndex] ?? from.children[oldIndex - 1]?.nextSibling ?? null);
        place(oldIndex, newIndex);
      },
    });
    return () => sortable.destroy();
  });

  const saved = () => {
    saving = true;
    const sent = $state.snapshot(draft) as PageDraft;
    return async ({ result, update }: Parameters<ReturnType<typeof keep>>[0]) => {
      try {
        await settle(result, update);
        if (result.type === 'success') {
          draft = carryEdits($state.snapshot(draft) as PageDraft, sent, data.saved);
          base = data.saved;
        }
      } finally {
        saving = false;
      }
    };
  };

  const photoSent = () => async ({ result, update }: Parameters<ReturnType<typeof keep>>[0]) => {
    try {
      await settle(result, update);
    } finally {
      photoSends++;
    }
  };

  function discard() {
    draft = copy(base);
  }
</script>

<div class="pe-bar">
  <div class="pe-bar-words">
    <h1>Page editor</h1>
    <p class="help" role="status">{dirty ? 'You have changes that aren’t on your site yet.' : 'Your home page, the way shoppers see it. Change it here, then save.'}</p>
  </div>
  <div class="pe-bar-acts">
    <button class="sbtn" type="button" onclick={discard} disabled={!dirty || saving}>Start over</button>
    <form method="post" action="?/save" use:enhance={saved}>
      <input type="hidden" name="changes" value={JSON.stringify(changes)} />
      <button class="btn btn-hot" type="submit" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save changes'}</button>
    </form>
  </div>
</div>
<Toast result={form} back="/admin/page" />

<div class="pe">
  <div class="pe-tools">
    <section class="apanel" aria-labelledby="pe-parts">
      <h2 id="pe-parts">Sections</h2>
      <p class="help">Drag to change the order. Pick one to change its words.</p>
      <ul class="pe-parts">
        <li class:on={selected === TOP_PART}>
          <span class="pe-pin" aria-hidden="true">★</span>
          <button class="pe-name" type="button" aria-pressed={selected === TOP_PART} onclick={() => (selected = TOP_PART)}>{PART_NAMES[TOP_PART]}<small>Always first</small></button>
        </li>
      </ul>
      <ol class="pe-parts" bind:this={list}>
        {#each movable as part, i (part)}
          <li class:on={selected === part} class:off={!shown(part)}>
            <button class="grip" type="button" tabindex="-1" aria-label="Drag to move {PART_NAMES[part]}">⠿</button>
            <button class="pe-name" type="button" aria-pressed={selected === part} onclick={() => (selected = part)}>{PART_NAMES[part]}{#if !shown(part)}<small>Hidden</small>{/if}</button>
            {#if CAN_HIDE.includes(part)}<button class="sbtn" type="button" onclick={() => toggle(part)}>{shown(part) ? 'Hide' : 'Show'}</button>{/if}
            <span class="mover">
              <button class="arrow" type="button" disabled={i === 0} aria-label="Move {PART_NAMES[part]} up" onclick={() => place(i, i - 1)}>▲</button>
              <button class="arrow" type="button" disabled={i === movable.length - 1} aria-label="Move {PART_NAMES[part]} down" onclick={() => place(i, i + 1)}>▼</button>
            </span>
          </li>
        {/each}
      </ol>
    </section>

    <section class="apanel pe-fields" aria-labelledby="pe-editing">
      <h2 id="pe-editing">{PART_NAMES[selected]}</h2>
      {#if !shown(selected)}<p class="pe-off">This section is hidden. <button class="sbtn" type="button" onclick={() => toggle(selected)}>Show it</button></p>{/if}
      {#if editor.note}<p class="help">{editor.note}</p>{/if}

      {#if editor.photo}
        {@const spot = editor.photo}
        {@const key = data.photos[spot.spot]}
        <div class="photospot">
          {#if key}<img class="store-photo" src="/photos/{key}" alt="" />{/if}
          <form method="post" action="?/photo" enctype="multipart/form-data" class="stack" use:enhance={photoSent}>
            <input type="hidden" name="spot" value={spot.spot} />
            {#key `${spot.spot}|${key}|${photoSends}`}
              <PhotoPicker label={key ? `Change ${spot.title.toLowerCase()}` : `Add ${spot.title.toLowerCase()}`} hint={spot.hint} max={1} sendOnPick={true} />
            {/key}
          </form>
          {#if key}
            <form method="post" action="?/clearPhoto" use:enhance={keep}><input type="hidden" name="spot" value={spot.spot} /><button class="sbtn" type="submit">Remove this photo</button></form>
          {/if}
          <p class="hint">A photo goes on your site as soon as you pick it.</p>
        </div>
      {/if}

      <div class="stack">
        {#each editor.fields as f (`${f.at}.${f.key}`)}
          {@const id = `pe-${f.at}-${f.key}`}
          {#if f.kind === 'text'}
            <div class="field">
              <label for={id}>{f.label}</label>
              {#if f.hint}<span class="hint">{f.hint}</span>{/if}
              <input {id} maxlength={f.max} bind:value={() => text(f), (v) => setText(f, v)} />
            </div>
          {:else if f.kind === 'area'}
            <div class="field">
              <label for={id}>{f.label}</label>
              {#if f.hint}<span class="hint">{f.hint}</span>{/if}
              <textarea {id} rows={f.rows} maxlength={f.max} bind:value={() => text(f), (v) => setText(f, v)}></textarea>
            </div>
          {:else if f.kind === 'choice'}
            <div class="field">
              <label for={id}>{f.label}</label>
              <select {id} bind:value={() => text(f), (v) => setText(f, v)}>
                {#each f.choices as [value, label] (value)}<option {value}>{label}</option>{/each}
              </select>
            </div>
          {:else if f.kind === 'list'}
            <fieldset class="pe-list">
              <legend>{f.label}</legend>
              {#each items(f) as _, i}
                <div class="pe-row">
                  <input aria-label="{f.label} {i + 1}" maxlength="200" bind:value={() => items(f)[i], (v) => (items(f)[i] = v)} />
                  <button class="sbtn warn" type="button" aria-label="Remove {f.label.toLowerCase()} {i + 1}" onclick={() => items(f).splice(i, 1)}>Remove</button>
                </div>
              {/each}
              <button class="sbtn" type="button" disabled={items(f).length >= f.most} onclick={() => items(f).push('')}>{f.add}</button>
            </fieldset>
          {:else}
            <fieldset class="pe-list">
              <legend>{f.label}</legend>
              {#each rows(f) as row, i}
                <div class="pe-row many">
                  {#each f.columns as c (c.name)}
                    {#if c.choices}
                      <select aria-label="{c.label} {i + 1}" bind:value={() => row[c.name], (v) => (row[c.name] = v)}>
                        {#each c.choices as [value, label] (value)}<option {value}>{label}</option>{/each}
                      </select>
                    {:else}
                      <input aria-label="{c.label} {i + 1}" placeholder={c.label} maxlength={c.max} bind:value={() => row[c.name], (v) => (row[c.name] = v)} />
                    {/if}
                  {/each}
                  <button class="sbtn warn" type="button" aria-label="Remove row {i + 1}" onclick={() => rows(f).splice(i, 1)}>Remove</button>
                </div>
              {/each}
              <button class="sbtn" type="button" disabled={rows(f).length >= f.most} onclick={() => rows(f).push(blankRow(f.columns))}>{f.add}</button>
            </fieldset>
          {/if}
        {/each}
      </div>
    </section>
  </div>

  <div class="pe-view">
    <div class="pe-view-top">
      <b>Preview</b>
      <span class="hint">Click a part of the page to edit it.</span>
      <span class="pe-screens" role="group" aria-label="Preview size">
        <button class="sbtn" type="button" aria-pressed={screen === 'computer'} onclick={() => (screen = 'computer')}>Computer</button>
        <button class="sbtn" type="button" aria-pressed={screen === 'phone'} onclick={() => (screen = 'phone')}>Phone</button>
      </span>
    </div>
    <div class="pe-stage" class:phone={screen === 'phone'} bind:clientWidth={viewWidth}>
      {#key stamp}
        <iframe
          bind:this={frame}
          title="Preview of your home page"
          src={PREVIEW_URL}
          style="width:{screen === 'computer' ? 1280 : 390}px;height:{100 / scale}%;transform:scale({scale})"
        ></iframe>
      {/key}
    </div>
  </div>
</div>
