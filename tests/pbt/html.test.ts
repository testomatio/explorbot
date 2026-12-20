import { expect, test } from 'bun:test';
import { computeHtmlFingerprint, htmlDiff, liveRegionMessages, pathToXPath } from '../../src/utils/html-diff.ts';
import { extractHeadings, extractLinks, htmlCombinedSnapshot, htmlMinimalUISnapshot, inferHtmlRole, sanitizeHtmlString } from '../../src/utils/html.ts';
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
