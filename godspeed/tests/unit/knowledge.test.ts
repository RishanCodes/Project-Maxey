// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { keywords, plainText, renderMarkdown } from '@/lib/markdown';
import { relatedNotes, searchNotes } from '@/modules/knowledge/Knowledge';
import type { Note } from '@/db/types';

const note = (p: Partial<Note> & { id: string; title: string }): Note => ({ createdAt: '', updatedAt: '2026-12-01T00:00:00Z', body: '', type: 'note', folder: '', tags: [], pinned: false, url: '', refs: [], archived: false, ...p });

describe('Markdown rendering', () => {
  it('sanitises scripts and event handlers', () => {
    const html = renderMarkdown('Hi <img src=x onerror="alert(1)"><script>alert(2)</script> [x](javascript:alert(3))');
    expect(html).not.toMatch(/onerror|<script|javascript:/i);
  });
  it('resolves wiki links by title and marks missing ones', () => {
    const html = renderMarkdown('See [[Study Techniques]] and [[Nope]]', new Map([['study techniques', 'n1']]));
    expect(html).toContain('href="#/knowledge/n1"');
    expect(html).toContain('wikilink missing');
  });
  it('opens external links safely', () => {
    expect(renderMarkdown('[a](https://example.com)')).toContain('rel="noopener noreferrer"');
  });
  it('extracts keywords and plain text', () => {
    expect(keywords('The crossover and the Crossover drill')).toEqual(['crossover', 'crossover', 'drill']);
    expect(plainText('# Title\n**bold** [[Link|alias]]')).toBe('Title bold alias');
  });
});

describe('Knowledge search and related notes', () => {
  const a = note({ id: 'a', title: 'Calculus formulas', body: 'derivative chain rule integral', tags: ['math'] });
  const b = note({ id: 'b', title: 'Study techniques', body: 'spaced repetition practice testing', tags: ['learning'] });
  const c = note({ id: 'c', title: 'Integration practice', body: 'integral substitution chain rule derivative', tags: ['math'] });
  it('requires every term and ranks title matches first', () => {
    const r = searchNotes([a, b, c], 'integral chain');
    expect(r.map((x) => x.note.id)).toEqual(expect.arrayContaining(['a', 'c']));
    expect(r.find((x) => x.note.id === 'b')).toBeUndefined();
    expect(searchNotes([a, b, c], 'calculus')[0].note.id).toBe('a');
  });
  it('relates notes by tags and shared words, with reasons', () => {
    const r = relatedNotes(a, { notes: [a, b, c], links: [] });
    expect(r[0].note.id).toBe('c');
    expect(r[0].reasons.join(' ')).toMatch(/tags: math/);
    expect(r.find((x) => x.note.id === 'b')).toBeUndefined();
  });
});
