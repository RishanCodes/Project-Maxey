import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Renders note markdown to sanitised HTML. [[Wiki links]] become links to the matching note
 * (by case-insensitive title) or a "missing" marker that offers to create it.
 */
export function renderMarkdown(body: string, titleToId: Map<string, string> = new Map()): string {
  const withLinks = body.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, rawTitle: string, alias?: string) => {
    const title = rawTitle.trim();
    const label = (alias ?? title).trim().replace(/[[\]]/g, '');
    const id = titleToId.get(title.toLowerCase());
    return id ? `<a class="wikilink" href="#/knowledge/${encodeURIComponent(id)}">${escapeHtml(label)}</a>` : `<a class="wikilink missing" href="#/knowledge?new=1&title=${encodeURIComponent(title)}" title="No note with this title yet. Click to create it.">${escapeHtml(label)}</a>`;
  });
  const html = marked.parse(withLinks, { async: false, gfm: true, breaks: true }) as string;
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel'] });
  // External links open in a new tab without leaking the opener.
  return clean.replace(/<a href="(https?:[^"]*)"/g, '<a target="_blank" rel="noopener noreferrer" href="$1"');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const STOP = new Set('the a an and or of to in on for with is are was were be been it this that as at by from your you i my me we our not but if then so do does did can will just about into over than too very also more most some any all each per via vs'.split(' '));

/** Lowercased significant words (length ≥ 3, not stop words). */
export function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? []).filter((w) => !STOP.has(w));
}

/** Plain-text preview of markdown. */
export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, t, a) => a ?? t)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
