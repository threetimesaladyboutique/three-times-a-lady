<script lang="ts">
  import { enhance } from '$app/forms';
  import { keep, settle } from '$lib/adminForms';
  import PhotoPicker from '$lib/components/admin/PhotoPicker.svelte';
  import PurseForm from '$lib/components/admin/PurseForm.svelte';
  import Toast from '$lib/components/admin/Toast.svelte';
  import { dollarsText } from '$lib/money';
  import { photoSrc } from '$lib/photos';
  import type { ActionData, PageData } from './$types';

  const MAX_PHOTOS = 10;
  let { data, form }: { data: PageData; form: ActionData } = $props();
  const p = $derived(data.product);
  const values = $derived(
    form && 'fields' in form && form.fields
      ? form.fields
      : {
          name: p.name,
          price: dollarsText(p.price_cents),
          sale_price: dollarsText(p.sale_price_cents),
          description: p.description,
          style: p.category_slug ?? '',
          status: p.status,
          sold: p.sold_out,
          colors: p.colors.join('\n'),
        },
  );
  const added = $derived(
    data.added
      ? { done: `Added. ${p.status === 'live' ? 'It’s on the site.' : 'It shows on the site once you choose to show it.'}`, change_id: data.addedChange, more: { href: '/admin/purses/new', label: 'Add another' } }
      : null,
  );
  const shownColors = $derived(new Set(p.photos.map((ph) => ph.color.toLowerCase()).filter(Boolean)));
  const noPhotoColors = $derived(shownColors.size > 0 ? p.colors.filter((c) => !shownColors.has(c.toLowerCase())) : []);
  const listed = (names: string[]) => (names.length < 3 ? names.join(' or ') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);
  let sends = $state(0);
  let sending = $state(false);
</script>

<p class="backrow"><a class="sbtn" href="/admin/purses">← All purses</a></p>
<h1>{p.name}</h1>
{#if p.status === 'live'}
  <p><a class="sbtn" href="/p/{p.slug}" target="_blank" rel="noopener">See it on the site</a></p>
{:else}
  <p class="help">{p.status === 'draft' ? 'This is a draft. It isn’t on the site yet.' : 'This purse is hidden. It isn’t on the site.'}</p>
{/if}

<div class="editgrid">
<section class="apanel photos-card" aria-labelledby="photos-head">
<h2 id="photos-head">Photos</h2>
{#if p.photos.length === 0}
  <p class="help">No photos yet. Add one below.</p>
{:else}
  <p class="help">The top photo is the cover. Use the arrows to change the order.{#if p.colors.length > 0}{' '}Set “Shows” on a photo to have it appear when a shopper picks that color.{/if}</p>
  <ul class="photos">
    {#each p.photos as ph, i (ph.id)}
      <li>
        <img src={photoSrc(ph.key, 'thumb', false)} alt="" loading="lazy" />
        <span class="grow pname">{i === 0 ? 'Cover' : `Photo ${i + 1}`}</span>
        <form method="post" action="?/movePhoto" class="mover" use:enhance={keep}>
          <input type="hidden" name="photo_id" value={ph.id} />
          <button class="arrow" name="to" value={p.photos[i - 1]?.id ?? ''} type="submit" disabled={i === 0} aria-label="Move photo {i + 1} up">▲</button>
          <button class="arrow" name="to" value={p.photos[i + 1]?.id ?? ''} type="submit" disabled={i === p.photos.length - 1} aria-label="Move photo {i + 1} down">▼</button>
        </form>
        <form
          method="post"
          action="?/removePhoto"
          use:enhance={({ cancel }) => {
            if (!confirm('Remove this photo? You can undo it.')) cancel();
            return keep();
          }}
        >
          <input type="hidden" name="photo_id" value={ph.id} /><button class="sbtn warn" type="submit">Remove</button>
        </form>
        {#if p.colors.length > 0}
          <form method="post" action="?/photoColor" class="photocolor" use:enhance={keep}>
            <input type="hidden" name="photo_id" value={ph.id} />
            <label class="visually-hidden" for="pc-{ph.id}">Color this photo shows</label>
            <select id="pc-{ph.id}" name="color" onchange={(e) => e.currentTarget.form?.requestSubmit()}>
              <option value="" selected={!ph.color}>Shows: every color</option>
              {#each p.colors as c (c)}<option value={c} selected={ph.color.toLowerCase() === c.toLowerCase()}>Shows: {c}</option>{/each}
            </select>
            <noscript><button class="sbtn" type="submit">Save</button></noscript>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
  {#if noPhotoColors.length}<p class="help nocolor" role="note">No photo shows {listed(noPhotoColors)} yet.</p>{/if}
{/if}
<form
  method="post"
  action="?/addPhotos"
  enctype="multipart/form-data"
  class="stack addphotos"
  use:enhance={() => {
    sending = true;
    return async ({ result, update }) => {
      try {
        await settle(result, update, true);
      } finally {
        sending = false;
        sends++;
      }
    };
  }}
>
  {#key sends}
    <PhotoPicker label="Add photos" hint={sending ? '(adding…)' : '(they go on the site as soon as you pick them)'} max={MAX_PHOTOS} sendOnPick={true} />
  {/key}
</form>
</section>

<section class="apanel details-card" aria-labelledby="details-head">
<h2 id="details-head">Details</h2>
{#key [p.name, p.price_cents, p.sale_price_cents, p.description, p.category_slug, p.status, p.sold_out, ...p.colors].join('|')}
  <PurseForm {values} styles={data.styles} submit="Save changes" isNew={false} />
{/key}
</section>
</div>

<Toast result={form ?? added} back="/admin/purses/{p.id}" />
