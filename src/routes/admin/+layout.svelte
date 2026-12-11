<script lang="ts">
  import type { Snippet } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import type { LayoutData } from './$types';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();
  const here = (href: string) => (href === '/admin' ? page.url.pathname === '/admin' : page.url.pathname.startsWith(href)) ? 'page' : undefined;
  const TITLES: [string, string][] = [
    ['/admin/sign-in', 'Sign in'],
    ['/admin/purses/new', 'Add a purse'],
    ['/admin/purses', 'Purses'],
    ['/admin/styles', 'Styles'],
    ['/admin/gift-cards', 'Gift cards'],
    ['/admin/emails', 'Email list'],
    ['/admin/store', 'Store info'],
    ['/admin/page', 'Page editor'],
    ['/admin/changes', 'Recent changes'],
    ['/admin', 'Orders'],
  ];
  const title = $derived(TITLES.find(([path]) => page.url.pathname.startsWith(path))?.[1] ?? 'Store manager');

  afterNavigate(() => {
    for (const current of document.querySelectorAll<HTMLElement>('.adm-top nav [aria-current=page], .tabs [aria-current=true]')) {
      const row = current.parentElement;
      if (row) row.scrollLeft += current.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - current.offsetWidth) / 2;
    }
  });
</script>

<svelte:head>
  <title>{title} | {data.settings.store.short_name || data.settings.store.name}</title>
  <meta name="robots" content="noindex" />
  <link rel="stylesheet" href="/admin.css" />
  {#if data.signedIn}<script src="/admin-webmcp.js" defer></script>{/if}
</svelte:head>

<div class="adm">
  {#if data.signedIn}
    <header class="adm-top">
      <div class="in">
        <div class="adm-brand">
          <b>{data.settings.store.short_name || data.settings.store.name}</b>
          <span class="adm-side">
            <a href="/" target="_blank" rel="noopener">See my site</a>
            <form method="post" action="/admin/sign-out"><button type="submit">Sign out</button></form>
          </span>
        </div>
        <nav aria-label="Store manager">
          <a href="/admin" aria-current={here('/admin')}>Orders</a>
          <a href="/admin/purses" aria-current={here('/admin/purses')}>Purses</a>
          <a href="/admin/styles" aria-current={here('/admin/styles')}>Styles</a>
          <a href="/admin/gift-cards" aria-current={here('/admin/gift-cards')}>Gift cards</a>
          <a href="/admin/emails" aria-current={here('/admin/emails')}>Email list</a>
          <a href="/admin/store" aria-current={here('/admin/store')}>Store info</a>
          <a href="/admin/page" aria-current={here('/admin/page')}>Page editor</a>
          <a href="/admin/changes" aria-current={here('/admin/changes')}>Changes</a>
        </nav>
      </div>
    </header>
  {/if}
  <main class="adm-main" id="main">
    {@render children()}
  </main>
</div>
