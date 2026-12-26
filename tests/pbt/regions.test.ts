import { afterAll, beforeAll, expect, test } from 'bun:test';
import { ActionResult } from '../../src/action-result.ts';
import Action from '../../src/action.ts';
import { ConfigParser } from '../../src/config.ts';
import { Overlay, OverlayPage } from '../../src/utils/overlay.ts';
import { addedSubtrees } from '../../src/utils/region.ts';
import { fc, label, route, word } from './generators.ts';

beforeAll(() => ConfigParser.setupTestConfig());
afterAll(() => ConfigParser.resetForTesting());

const layout = { rendered: true, inViewport: true, outOfFlow: true, centerBelongs: true, holdsViewportCenter: true, controls: 3 };
const delta = fc.constantFrom(-1, 0, 1);
test('region size, page fraction and dominance boundaries', () => {
  fc.assert(
    fc.property(delta, delta, delta, fc.integer({ min: 2, max: 10 }), (floor, ratio, dominance, k) => {
      const size = 5000 + floor;
      const large = 6000 * k + ratio;
      const sized = addedSubtrees(diff([part(1, size, large)], 10000 * k));
      expect(sized).toHaveLength(Number(ratio <= 0));
      if (sized.length) expect(sized[0].sizable).toBe(floor >= 0);
      const pair = diff([part(1, 5100, 7000 * k + dominance), part(2, 5000, 3000 * k - dominance)], 20000 * k);
      expect(addedSubtrees(pair)).toHaveLength(2 * Number(dominance >= 0));
    })
  );
});

test('covered candidates are skipped and navigation limits apply before layout', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.boolean(), delta, fc.boolean(), async (n, sameUrl, offset, visible) => {
      const input = diff(
        Array.from({ length: n }, (_, i) => part(i + 1, 400 - i, 500)),
        10000
      );
      input.sameUrl = sameUrl;
      input.similarity = 50 + offset;
      let calls = 0;
      const page = new OverlayPage({ evaluate: async () => ({ ...layout, centerBelongs: ++calls === n && visible }) });
      const found = await page.detectRegion(input);
      if (!sameUrl && offset < 0) {
        expect(calls).toBe(0);
        expect(found).toBeNull();
        return;
      }
      expect(calls).toBe(n);
      if (!visible) {
        expect(found).toBeNull();
        return;
      }
      expect(found?.isModal).toBe(true);
      expect(found?.xpath).toBe(`//body/div[${n}]`);
      expect(found?.root).toBe(`#panel${n}`);
    })
  );
});

test('modal score respects viewport coverage and control count', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 6 }), fc.constantFrom(0, 24, 25, 26, 37, 38, 74, 75, 76, 100), fc.boolean(), async (controls, percent, center) => {
      const input = diff([part(1, 200, 220)], 1000);
      const page = new OverlayPage({ evaluate: async () => ({ ...layout, controls, holdsViewportCenter: center, viewportCoverage: percent / 100 }) });
      const found = await page.detectRegion(input);
      let coverage = percent;
      if (center) coverage = 100;
      expect(!!found?.isModal).toBe(Math.min(controls, 3) * coverage >= 75);
      const failed = new OverlayPage({
        evaluate: async () => {
          throw new Error('detached');
        },
      });
      expect(await failed.detectRegion(input)).toBeNull();
    })
  );
});

test('closing a nested overlay restores only a visible parent', async () => {
  await fc.assert(
    fc.asyncProperty(route, label, word, fc.boolean(), async (url, name, root, visible) => {
      const parent = new Overlay({ name, root, xpath: '//body/div[1]' });
      const child = new Overlay({ name: 'child', xpath: '//body/div[2]', parent });
      const previous = new ActionResult({ url, html: '<div>parent</div><div>child</div>', overlay: child, ariaSnapshot: '- dialog "background"' });
      expect(previous.overlay.name).toBe('child');
      expect(child.withGeometry(parent).name).toBe('child');
      expect(child.withGeometry(parent).root).toBe(root);
      const next = new ActionResult({ url, html: '<div>parent</div>' });
      const action = new Action({} as any, { getCurrentState: () => previous } as any);
      action.playwrightHelper = { page: { evaluate: async (_fn: unknown, { config }: any) => ({ ...layout, rendered: visible && config.xpath === parent.xpath }) } };
      await (action as any).detectRegion(next);
      expect(next.overlay.isOpen).toBe(visible);
      if (visible) expect(next.overlay.name).toBe(name);
    })
  );
});

function part(index: number, size: number, rawSize: number) {
  return { container: `#panel${index}`, subtree: `<div>${'x'.repeat(size - 11)}</div>`, rawSize, added: [`ELEMENT:html[1]/body[1]/div[${index}]`], removed: [] };
}
function diff(parts: ReturnType<typeof part>[], pageSize: number) {
  return { parts, pageSize, previousHtml: '', sameUrl: true, similarity: 100 };
}
