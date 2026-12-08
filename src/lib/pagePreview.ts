import { PAGE_PARTS, type PagePart } from './pageLayout';
import type { Settings } from './settings';

export const PREVIEW_QUERY = 'edit';
export const PREVIEW_URL = `/?${PREVIEW_QUERY}=1`;

export type PageDraft = { layout: Record<string, unknown>; home: Record<string, unknown>; about: Record<string, unknown> };
export type EditorMessage = { type: 'page-draft'; draft: PageDraft; focus: PagePart | null };
export type PreviewMessage = { type: 'page-ready' } | { type: 'page-part'; part: PagePart };

export function withDraft(s: Settings, draft: PageDraft): Settings {
  return {
    ...s,
    layout: { ...s.layout, ...draft.layout },
    home: { ...s.home, ...draft.home },
    about: { ...s.about, ...draft.about },
  } as Settings;
}

const PREVIEW_CSS = `[data-part],a,button{cursor:pointer}#page-editing{position:absolute;z-index:2147483000;pointer-events:none;box-sizing:border-box;border:4px solid #e0177c;border-radius:6px;display:none}`;

function isDraft(v: unknown): v is PageDraft {
  const plain = (x: unknown) => typeof x === 'object' && x !== null && !Array.isArray(x);
  return plain(v) && (['layout', 'home', 'about'] as const).every((k) => plain((v as Record<string, unknown>)[k]));
}

export function connectPreview(onDraft: (draft: PageDraft) => void): () => void {
  if (window.parent === window || !new URLSearchParams(location.search).has(PREVIEW_QUERY)) return () => {};
  const editor = window.parent;
  const origin = location.origin;
  const tell = (message: PreviewMessage) => editor.postMessage(message, origin);

  const style = document.createElement('style');
  style.textContent = PREVIEW_CSS;
  document.head.appendChild(style);

  const frame = document.createElement('div');
  frame.id = 'page-editing';
  document.body.appendChild(frame);

  let focused: PagePart | null = null;
  const show = (scroll: boolean) => {
    const el = focused ? document.querySelector(`[data-part="${focused}"]`) : null;
    if (!el) {
      frame.style.display = 'none';
      return;
    }
    const box = el.getBoundingClientRect();
    const top = box.top + window.scrollY;
    Object.assign(frame.style, { display: 'block', top: `${top}px`, left: `${box.left + window.scrollX}px`, width: `${box.width}px`, height: `${box.height}px` });
    if (!scroll) return;
    const header = document.querySelector('header.top');
    const covered = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
    window.scrollTo({ top: Math.max(0, top - covered - 12), behavior: 'smooth' });
  };
  const sized = new ResizeObserver(() => show(false));
  sized.observe(document.body);

  const heard = (e: MessageEvent) => {
    if (e.origin !== origin || e.source !== editor) return;
    const data = e.data as Partial<EditorMessage> | null;
    if (!data || data.type !== 'page-draft' || !isDraft(data.draft)) return;
    onDraft(data.draft);
    const next = data.focus && (PAGE_PARTS as readonly string[]).includes(data.focus) ? data.focus : null;
    const moved = next !== focused;
    focused = next;
    requestAnimationFrame(() => show(moved));
  };

  const clicked = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const part = (e.target as Element | null)?.closest?.('[data-part]')?.getAttribute('data-part');
    if (part && (PAGE_PARTS as readonly string[]).includes(part)) tell({ type: 'page-part', part: part as PagePart });
  };

  window.addEventListener('message', heard);
  document.addEventListener('click', clicked, true);
  tell({ type: 'page-ready' });
  return () => {
    window.removeEventListener('message', heard);
    document.removeEventListener('click', clicked, true);
    sized.disconnect();
    style.remove();
    frame.remove();
  };
}
