<script lang="ts">
  import { enhance } from '$app/forms';

  type Props = { heading?: string; text?: string; source?: string; tone?: 'light' | 'dark'; email?: string; name?: string; problem?: string };
  let {
    heading = 'Hear about new arrivals and sales',
    text = 'Be the first to know. You can unsubscribe any time.',
    source = 'website',
    tone = 'light',
    email = '',
    name = '',
    problem = '',
  }: Props = $props();

  const uid = $props.id();
  let joined = $state(false);
  let sending = $state(false);
  let said = $state('');
  const trouble = $derived(said || problem);
</script>

<div class="es" class:dark={tone === 'dark'} role="group" aria-labelledby={heading ? `${uid}-h` : undefined} aria-label={heading ? undefined : 'Email list sign-up'}>
  {#if heading}<h2 class="es-h" id="{uid}-h">{heading}</h2>{/if}
  {#if joined}
    <p class="es-done" role="status">You’re on the list. Thank you!</p>
  {:else}
    {#if text}<p class="es-text">{text}</p>{/if}
    <form
      class="es-form"
      method="post"
      action="/signup?/join"
      use:enhance={() => {
        sending = true;
        said = '';
        return async ({ result }) => {
          sending = false;
          if (result.type === 'success') joined = true;
          else if (result.type === 'failure') said = String(result.data?.problem ?? 'Please check your email address and try again.');
          else said = 'That didn’t go through. Please try again.';
        };
      }}
    >
      <input type="hidden" name="source" value={source} />
      <div class="es-trap" aria-hidden="true">
        <label for="{uid}-w">Leave this empty</label>
        <input id="{uid}-w" name="website" type="text" tabindex="-1" autocomplete="off" />
      </div>
      <div class="es-field es-email">
        <label for="{uid}-e">Email</label>
        <input id="{uid}-e" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" required value={email} placeholder="you@example.com" aria-invalid={trouble ? 'true' : undefined} aria-describedby={trouble ? `${uid}-p` : undefined} />
      </div>
      <div class="es-field">
        <label for="{uid}-n">First name <span>(optional)</span></label>
        <input id="{uid}-n" name="name" type="text" autocomplete="given-name" maxlength="60" value={name} />
      </div>
      <button class="btn btn-hot es-go" type="submit" disabled={sending}>Sign me up</button>
      {#if trouble}<p class="es-problem" id="{uid}-p" role="alert">{trouble}</p>{/if}
    </form>
  {/if}
</div>

<style>
  .es {
    max-width: 760px;
    margin: 0 auto;
    text-align: left;
    color: var(--ink);
  }
  .es-h {
    margin: 0 0 6px;
    font-size: 28px;
    line-height: 1.2;
  }
  .es-text {
    margin: 0 0 14px;
    font-size: 16px;
    color: #5d4a53;
  }
  .es-form {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto;
    gap: 12px;
    align-items: end;
  }
  .es-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .es-field label {
    font-weight: 600;
    font-size: 15px;
  }
  .es-field label span {
    font-weight: 400;
    color: #6b5a62;
  }
  .es-field input {
    font: inherit;
    font-size: 17px;
    border: 1.5px solid #d9c2cc;
    border-radius: 12px;
    padding: 12px 14px;
    background: #fff;
    color: #0e0b0d;
    min-height: 50px;
    width: 100%;
  }
  .es-field input:focus {
    border-color: var(--hot);
    outline: 3px solid rgba(207, 63, 122, 0.3);
    outline-offset: 0;
  }
  .es-field input[aria-invalid='true'] {
    border-color: #b0124a;
    border-width: 2px;
  }
  .es-go {
    min-height: 50px;
    font: inherit;
    font-size: 17px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .es-go:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .es-problem {
    grid-column: 1 / -1;
    margin: 0;
    color: #b0124a;
    font-weight: 600;
    font-size: 15px;
  }
  .es-done {
    margin: 4px 0 0;
    font-size: 19px;
    font-weight: 600;
  }
  .es-trap {
    position: absolute;
    left: -10000px;
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .es.dark {
    color: #fff;
  }
  .es.dark .es-text,
  .es.dark .es-field label span {
    color: #cfc3ca;
  }
  .es.dark .es-field input {
    border-color: #fff;
  }
  .es.dark .es-problem {
    color: #ffb3cc;
  }
  @media (max-width: 640px) {
    .es-form {
      grid-template-columns: 1fr;
    }
    .es-h {
      font-size: 24px;
    }
    .es-go {
      width: 100%;
    }
  }
</style>
