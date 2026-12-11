<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { settle } from '$lib/adminForms';
  import PhotoPicker from '$lib/components/admin/PhotoPicker.svelte';
  import { blastHtml, buttonLink, MAX_BLAST_PHOTOS, MAX_BODY, MAX_BUTTON_TEXT, MAX_SUBJECT, people, photoUrl, PREVIEW_UNSUBSCRIBE, unsubscribeUrl, type EmailLook } from '$lib/emailBlast';
  import { photoSrc } from '$lib/photos';

  type Draft = { id: number; subject: string; body: string; images: string[]; button_text: string; button_url: string; made_by: string };
  type Props = { draft: Draft | null; look: EmailLook; origin: string; count: number; cap: number; connected: boolean; testTo: string; purses: { name: string; link: string }[]; resizing: boolean };
  let { draft, look, origin, count, cap, connected, testTo, purses, resizing }: Props = $props();

  const saved = untrack(() => draft);
  let subject = $state(saved?.subject ?? '');
  let body = $state(saved?.body ?? '');
  let buttonText = $state(saved?.button_text ?? '');
  let buttonUrl = $state(saved?.button_url ?? '');
  let asking = $state(false);
  let busy = $state('');
  let sends = $state(0);
  let wide = $state(true);

  const images = $derived(draft?.images ?? []);
  const link = $derived(buttonLink(buttonUrl, origin));
  const ready = $derived(subject.trim() !== '' && body.trim() !== '' && link !== null && (buttonText.trim() === '') === (buttonUrl.trim() === ''));
  const days = $derived(Math.ceil(count / Math.max(cap, 1)));
  const preview = $derived(
    blastHtml(
      look,
      { subject: subject.trim() || 'Your subject goes here', body: body.trim() || 'Your message shows here as you type.', images: images.map((k) => photoUrl(origin, k)), button_text: buttonText.trim(), button_url: link || (buttonText.trim() ? origin : '') },
      unsubscribeUrl(origin, PREVIEW_UNSUBSCRIBE),
    ),
  );
</script>

<form
  class="composer"
  method="post"
  action="?/write"
  enctype="multipart/form-data"
  use:enhance={({ submitter }) => {
    busy = (submitter as HTMLButtonElement | null)?.value || 'save';
    return async ({ result, update }) => {
      try {
        await settle(result, update);
      } finally {
        busy = '';
        asking = false;
        sends++;
      }
    };
  }}
>
  <div class="write">
    <input type="hidden" name="id" value={draft?.id ?? ''} />
    <button class="visually-hidden" type="submit" name="then" value="save" tabindex="-1" aria-hidden="true">Save draft</button>
    {#if draft?.made_by === 'muse'}<p class="help">Muse wrote this draft for you. Change anything you like.</p>{/if}
    <div class="field">
      <label for="em-subject">Subject <span class="hint">(what they see in their inbox)</span></label>
      <input id="em-subject" name="subject" bind:value={subject} maxlength={MAX_SUBJECT} placeholder="New fall purses are here" autocomplete="off" />
    </div>
    <div class="field">
      <label for="em-body">Message <span class="hint">(leave an empty line between paragraphs)</span></label>
      <textarea id="em-body" name="body" bind:value={body} rows="9" maxlength={MAX_BODY} placeholder="Hi friends,&#10;&#10;We just got in…"></textarea>
    </div>

    <div class="field">
      <span class="picker-label">Photos <span class="hint">(up to {MAX_BLAST_PHOTOS})</span></span>
      {#if images.length}
        <ul class="ephotos">
          {#each images as key, i (key)}
            <li>
              <img src={photoSrc(key, 'thumb', resizing)} alt="Photo {i + 1}" />
              <button class="sbtn warn" type="submit" name="remove_photo" value={key} disabled={busy !== ''}>Remove</button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
    {#if images.length < MAX_BLAST_PHOTOS}
      {#key sends}
        <PhotoPicker label={images.length ? 'Add another photo' : 'Add photos'} hint={busy === 'save' ? '(adding…)' : ''} max={MAX_BLAST_PHOTOS - images.length} sendOnPick={true} />
      {/key}
    {/if}

    <fieldset class="ebutton">
      <legend>Button <span class="hint">(optional)</span></legend>
      <div class="two">
        <div class="field">
          <label for="em-btext">Words on the button</label>
          <input id="em-btext" name="button_text" bind:value={buttonText} maxlength={MAX_BUTTON_TEXT} placeholder="Shop new arrivals" autocomplete="off" />
        </div>
        <div class="field">
          <label for="em-burl">Where it goes</label>
          <input id="em-burl" name="button_url" bind:value={buttonUrl} maxlength="500" placeholder={origin} autocomplete="off" aria-invalid={link === null ? 'true' : undefined} />
        </div>
      </div>
      <div class="field picklink">
        <label for="em-pick">Or pick a page</label>
        <select id="em-pick" onchange={(e) => { if (e.currentTarget.value) buttonUrl = e.currentTarget.value; e.currentTarget.value = ''; }}>
          <option value="">Choose…</option>
          <option value={origin}>My home page</option>
          {#each purses as p (p.link)}<option value={p.link}>{p.name}</option>{/each}
        </select>
      </div>
      {#if link === null}<p class="eproblem" role="alert">That link doesn’t look like a web address.</p>{/if}
    </fieldset>

    <div class="esend">
      <button class="sbtn" type="submit" name="then" value="save" disabled={busy !== ''}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button>
      <div class="etest">
        <label class="visually-hidden" for="em-test">Send the test to</label>
        <input id="em-test" name="test_to" type="email" value={testTo} placeholder="Your email address" autocomplete="email" />
        <button class="sbtn" type="submit" name="then" value="test" disabled={!connected || !ready || busy !== ''}>{busy === 'test' ? 'Sending the test…' : 'Send a test to me'}</button>
      </div>
      {#if !asking}
        <button class="btn btn-hot" type="button" disabled={!connected || !ready || count === 0 || busy !== ''} onclick={() => (asking = true)}>Send to {people(count)}</button>
      {/if}
    </div>
    {#if !connected}
      <p class="help">You can write and save emails now. Sending turns on once it’s connected.</p>
    {:else if count === 0}
      <p class="help">Nobody is on your list yet, so there’s no one to send to.</p>
    {:else if !ready}
      <p class="help">Add a subject and a message to send.</p>
    {/if}
    {#if asking}
      <div class="econfirm" role="group" aria-label="Send this email">
        <p><b>Send “{subject.trim()}” to {people(count)}?</b> It goes out right away and can’t be taken back.</p>
        {#if count > cap}<p>Your list is bigger than one day of sending, so {cap} go out today and the rest over the next {days - 1 === 1 ? 'day' : `${days - 1} days`}. You don’t need to do anything.</p>{/if}
        <div class="econfirm-acts">
          <button class="btn btn-hot" type="submit" name="then" value="send" disabled={busy !== ''}>{busy === 'send' ? 'Sending…' : 'Yes, send it'}</button>
          <button class="sbtn" type="button" disabled={busy !== ''} onclick={() => (asking = false)}>Not yet</button>
        </div>
      </div>
    {/if}
  </div>

  <div class="look">
    <div class="look-top">
      <b>How it will look</b>
      <span class="look-size">
        <button class="sbtn" type="button" aria-pressed={wide} onclick={() => (wide = true)}>Computer</button>
        <button class="sbtn" type="button" aria-pressed={!wide} onclick={() => (wide = false)}>Phone</button>
      </span>
    </div>
    <div class="look-frame" class:phone={!wide}>
      <iframe title="Email preview" sandbox="" srcdoc={preview}></iframe>
    </div>
  </div>
</form>

<style>
  .composer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  .write {
    display: grid;
    gap: 14px;
    min-width: 0;
  }
  .write .help {
    margin: 0;
  }
  textarea {
    resize: vertical;
    min-height: 180px;
  }
  .ephotos {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
  .ephotos li {
    display: grid;
    gap: 6px;
    justify-items: center;
  }
  .ephotos img {
    width: 96px;
    height: 96px;
    object-fit: cover;
    border-radius: 10px;
    border: 1px solid var(--line);
  }
  .ephotos .sbtn {
    min-height: 36px;
    padding: 5px 10px;
    font-size: 14px;
  }
  .ebutton {
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 10px 14px 14px;
    margin: 0;
    display: grid;
    gap: 10px;
    min-width: 0;
  }
  .ebutton legend {
    font-weight: 600;
    padding: 0 6px;
  }
  .picklink {
    max-width: 340px;
  }
  .eproblem {
    margin: 0;
    color: #9b1239;
    font-weight: 600;
  }
  .esend {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    padding-top: 4px;
  }
  .etest {
    display: flex;
    gap: 6px;
    flex: 1 1 300px;
    min-width: 0;
  }
  .etest input {
    flex: 1 1 140px;
    min-width: 0;
    min-height: 44px;
    padding: 8px 12px;
    border: 1.5px solid #d9c2cc;
    border-radius: 10px;
    font: inherit;
    background: #fff;
    color: inherit;
  }
  .esend .btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .econfirm {
    background: #fff8e6;
    border: 1px solid #ecd9a0;
    border-radius: 12px;
    padding: 14px 16px;
  }
  .econfirm p {
    margin: 0 0 10px;
  }
  .econfirm-acts {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .look {
    position: sticky;
    top: 12px;
    min-width: 0;
  }
  .look-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
  }
  .look-size {
    display: flex;
    gap: 6px;
  }
  .look-size .sbtn {
    min-height: 36px;
    padding: 5px 12px;
    font-size: 14px;
  }
  .look-size .sbtn[aria-pressed='true'] {
    background: #0e0b0d;
    border-color: #0e0b0d;
    color: #fff;
  }
  .look-frame {
    border: 1px solid var(--line);
    border-radius: 12px;
    overflow: hidden;
    background: #f6eef2;
  }
  .look-frame.phone {
    max-width: 390px;
    margin: 0 auto;
  }
  iframe {
    display: block;
    width: 100%;
    height: 640px;
    border: 0;
  }
  @media (max-width: 900px) {
    .composer {
      grid-template-columns: 1fr;
    }
    .look {
      position: static;
    }
    .look-size {
      display: none;
    }
    iframe {
      height: 520px;
    }
    .esend .btn,
    .esend > .sbtn {
      width: 100%;
    }
  }
</style>
