import { expect, test } from 'bun:test';
import { parseResearchSections, rebuildSectionMarkdown } from '../../src/ai/researcher/parser.ts';
import { isAriaRef, parseAriaRefs } from '../../src/utils/aria-ref.ts';
import { ariaTemplateSignature, collectInteractiveNodes, compactAriaSnapshot, detectFocusArea, diffAriaSnapshots, parseAriaLocator } from '../../src/utils/aria.ts';
import { controls, fc, label } from './generators.ts';

test('nested role trees preserve ordered references and template identity across renames', () => {
  fc.assert(
    fc.property(controls, fc.constantFrom('', 'f1', 'f42'), fc.integer({ min: 1, max: 5 }), fc.boolean(), (nodes, frame, depth, keep) => {
      const entries = nodes.map((node, i) => ({ ...node, ref: `${frame}e${i + 1}` }));
      const tree = (prefix: string) => [...Array.from({ length: depth }, (_, i) => `${'  '.repeat(i)}- group:`), ...entries.map(({ role, name, ref }) => `${'  '.repeat(depth)}- ${role} "${prefix}${name}" [ref=${ref}]`)].join('\n');
      const snapshot = tree('');
      expect(parseAriaRefs(snapshot)).toEqual(entries);
      expect(entries.every((e) => isAriaRef(e.ref))).toBe(true);
      const extracted = collectInteractiveNodes(snapshot).filter((node) => node.ref);
      expect(extracted).toEqual(entries);
      const compact = parseAriaRefs(compactAriaSnapshot(snapshot, keep));
      expect(compact.length).toBeGreaterThan(0);
      for (const entry of compact) expect(entry).toEqual(entries.find((source) => source.ref === entry.ref)!);
      expect(diffAriaSnapshots(snapshot, snapshot).count).toBe(0);
      expect(ariaTemplateSignature(snapshot).size).toBeGreaterThan(0);
      expect(ariaTemplateSignature(snapshot)).toEqual(ariaTemplateSignature(tree('Changed ')));
    })
  );
});

test('dialog focus, locator names and checkbox changes survive varied labels', () => {
  fc.assert(
    fc.property(label, label, fc.constantFrom('text', 'name'), (name, background, key) => {
      const before = `- heading "${background}"\n- dialog "${name}":\n  - checkbox "${name}"`;
      expect(detectFocusArea(before).name).toBe(name);
      expect(parseAriaLocator(JSON.stringify({ role: 'checkbox', [key]: name }))).toEqual({ role: 'checkbox', text: name });
      expect(diffAriaSnapshots(before, `${before} [checked]`).count).toBeGreaterThan(0);
    })
  );
});

test('quoted accessible names survive JSON and object literal locators', () => {
  fc.assert(
    fc.property(label, label, (first, second) => {
      const name = `${first}'s "${second}"`;
      expect(parseAriaLocator(`{ role: 'button', text: ${JSON.stringify(name)} }`)).toEqual({ role: 'button', text: name });
      const locator = JSON.stringify({ role: 'button', name });
      const expected = { role: 'button', text: name };
      expect(parseAriaLocator(locator)).toEqual(expected);
      expect(parseAriaLocator(`\`${locator}\``)).toEqual(expected);
      expect(parseAriaLocator(locator.slice(0, -1))).toBeNull();
      const [section] = parseResearchSections(`## Controls\n\n| Element | ARIA | CSS |\n|---|---|---|\n| Button | ${locator} | - |`);
      const [restored] = parseResearchSections(`## Controls\n\n${rebuildSectionMarkdown(section)}`);
      expect(restored.elements[0].aria).toEqual(expected);
    })
  );
});
