import { expect, test } from 'bun:test';
import { computeHtmlFingerprint, htmlDiff, liveRegionMessages, pathToXPath } from '../../src/utils/html-diff.ts';
import { collapseRepeatedRows, extractHeadings, extractLinks, htmlCombinedSnapshot, htmlMinimalUISnapshot, inferHtmlRole, sanitizeHtmlString } from '../../src/utils/html.ts';
import { controls, fc, label, word } from './generators.ts';

const page = fc.tuple(label, controls, fc.array(fc.constantFrom('div', 'section', 'article'), { maxLength: 8 })).map(([heading, nodes, tags]) => {
  let body = nodes
    .map(({ role, name }, i) => {
      if (role === 'link') return `<a href="/item/${i}">${name}</a>`;
      if (role === 'checkbox') return `<label><input type="checkbox">${name}</label>`;
      return `<button>${name}</button>`;
    })
    .join('');
  for (const tag of tags) body = `<${tag}>${body}</${tag}>`;
  return { heading, nodes, html: `<h1>${heading}</h1>${body}` };
});

test('sanitizing nested controls preserves semantics and ignores scripts and styles', () => {
  fc.assert(
    fc.property(page, word, ({ heading, nodes, html }, noise) => {
      const dirty = `<!--${noise}--><script>${noise}</script><style>.${noise}{}</style>${html}`;
      const clean = sanitizeHtmlString(dirty);
      expect(clean).toBe(sanitizeHtmlString(html));
      expect(sanitizeHtmlString(clean)).toBe(clean);
      expect(clean).not.toContain('<script');
      expect(extractHeadings(clean).h1).toBe(heading);
      expect(extractLinks(html)).toEqual(
        nodes.flatMap(({ role, name }, i) => {
          if (role !== 'link') return [];
          return [{ title: name, url: `/item/${i}` }];
        })
      );
      for (const snapshot of [htmlMinimalUISnapshot(dirty), htmlCombinedSnapshot(dirty)]) {
        for (const node of nodes) if (node.role !== 'checkbox') expect(snapshot).toContain(node.name);
      }
      expect(computeHtmlFingerprint(dirty)).toEqual(computeHtmlFingerprint(html));
    })
  );
});

test('malformed fragments remain processable and explicit roles win over defaults', () => {
  fc.assert(
    fc.property(page, fc.nat(), fc.string(), fc.constantFrom('button', 'tab', 'checkbox'), ({ html }, offset, text, role) => {
      const broken = `${html.slice(0, offset % html.length)}<table><td>${text}`;
      expect(typeof htmlCombinedSnapshot(sanitizeHtmlString(broken))).toBe('string');
      expect(inferHtmlRole({ tag: 'a', attrs: { href: '/', role: role.toUpperCase() } })).toBe(role);
      expect(extractLinks(`<a href="/" role="${role}">Title</a>`)).toEqual(extractLinks(`<a role="${role}" href="/">Title</a>`));
    })
  );
});

test('insertion and deletion report the mutated control and its sibling position', async () => {
  await fc.assert(
    fc.asyncProperty(page, word, async ({ html, nodes }, name) => {
      const before = `<main>${html}</main>`;
      const after = `${before}<button>Added ${name}</button>`;
      const same = await htmlDiff(before, before);
      expect(same.added).toEqual([]);
      expect(same.removed).toEqual([]);
      const forward = await htmlDiff(before, after);
      const backward = await htmlDiff(after, before);
      for (const diff of [forward, backward]) {
        expect(diff.similarity).toBeGreaterThanOrEqual(0);
        expect(diff.similarity).toBeLessThanOrEqual(100);
      }
      expect(forward.added).toContain(`BUTTON:Added ${name}`);
      expect(backward.removed).toContain(`BUTTON:Added ${name}`);
      const paths = forward.added.filter((s) => s.startsWith('ELEMENT:')).map((s) => pathToXPath(s.slice(8)));
      expect(paths).toContain('//body/button[1]');
      const live = `${before}<div role="status">Updated ${nodes.length}</div>`;
      expect(liveRegionMessages(live, live)).toEqual([]);
      expect(liveRegionMessages(live, live.replace('Updated ', 'Saved '))).toContain(`Saved ${nodes.length}`);
    })
  );
});

const recordRow = (id: number, kind: string) => `<li><a href="/users/${id}" eidx="e${id}">User ${id}</a><button class="${kind}" eidx="f1e${id}">Go</button></li>`;

test('collapsing a list of records keeps every kind of control and accounts for every row', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom('open', 'retry', 'remove'), { minLength: 1, maxLength: 40 }), (kinds) => {
      const html = collapseRepeatedRows(`<html><head></head><body><ul>${kinds.map((kind, i) => recordRow(i + 1, kind)).join('')}</ul></body></html>`);
      const kept = html.split('<li>').length - 1;
      const collapsed = Number(html.split('[')[1]?.split(' ')[0] || 0);
      expect(kept + collapsed).toBe(kinds.length);
      if (kinds.length < 5) expect(collapsed).toBe(0);
      if (kinds.length >= 5) expect(kept).toBeLessThanOrEqual(4);
      for (const kind of new Set(kinds)) expect(html).toContain(`class="${kind}"`);
    })
  );
});

test('controls that are distinct choices are never collapsed', () => {
  fc.assert(
    fc.property(fc.uniqueArray(word, { minLength: 5, maxLength: 30 }), fc.constantFrom('path', 'query', 'anchor'), (names, target) => {
      const href = { path: (name: string) => `/${name}z`, query: (name: string) => `/list?tab=${name}`, anchor: () => '#' }[target]!;
      const body = names.map((name) => `<div class="item"><a href="${href(name)}" eidx="e1"><svg class="icon"></svg><span>${name}</span></a></div>`).join('');
      const html = `<html><head></head><body>${body}</body></html>`;
      expect(collapseRepeatedRows(html)).toBe(html);
      const nav = `<html><head></head><body><nav>${names.map((_, i) => recordRow(i + 1, 'open')).join('')}</nav></body></html>`;
      expect(collapseRepeatedRows(nav)).toBe(nav);
    })
  );
});
