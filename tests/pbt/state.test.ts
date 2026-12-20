import { expect, test } from 'bun:test';
import { ActionResult } from '../../src/action-result.ts';
import { StateManager } from '../../src/state-manager.ts';
import { Overlay } from '../../src/utils/overlay.ts';
import { url, fc, label, word } from './generators.ts';

test('identity ignores incidental observations and restores after closing a region', () => {
  fc.assert(
    fc.property(url, label, word, fc.string(), (url, title, name, noise) => {
      const data = { url, html: `<h1>${title}</h1>` };
      const base = new ActionResult(data);
      const open = new ActionResult({ ...data, overlay: new Overlay({ name }) });
      const closed = new ActionResult({ ...data, html: `${data.html}<p>updated</p>`, screenshotFile: noise, browserLogs: [{ message: noise, type: 'error' }] });
      expect(open.hash).not.toBe(base.hash);
      expect(open.baseHash).toBe(base.hash);
      expect(closed.hash).toBe(base.hash);
      expect(open.hash).toBe(ActionResult.fromState(open).hash);
      expect(open.hash.length).toBeLessThanOrEqual(200);
      expect(open.hash).not.toContain('/');
    })
  );
});

test('long URLs and headings preserve distinct region identities', () => {
  fc.assert(
    fc.property(word, word, (slug, name) => {
      const prefix = slug.repeat(110);
      const result = new ActionResult({ url: `/${prefix}`, html: `<h1>${prefix}</h1><h2>More</h2>`, overlay: new Overlay({ name }) });
      const first = result.hash;
      expect(first).not.toBe(result.baseHash);
      expect(first.length).toBeLessThanOrEqual(200);
      result.overlay = new Overlay({ name: `other-${name}` });
      expect(result.hash).not.toBe(first);
      const left = new ActionResult({ url: '/', overlay: new Overlay({ name: `${prefix}-left` }) });
      const right = new ActionResult({ url: '/', overlay: new Overlay({ name: `${prefix}-right` }) });
      expect(left.hash).not.toBe(right.hash);
    })
  );
});

test('observation sequences preserve state, history, subscriptions and verification scope', () => {
  const observe = fc.record({ page: fc.integer({ min: 0, max: 2 }), open: fc.boolean(), passed: fc.boolean(), key: fc.constantFrom('a', 'b') });
  const command = fc.oneof({ weight: 6, arbitrary: observe }, fc.constantFrom('clear', 'toggle', 'block'));
  fc.assert(
    fc.property(fc.array(command, { minLength: 1, maxLength: 50 }), (commands) => {
      const manager = new StateManager(null!, null!);
      const history: string[] = [];
      const events: string[] = [];
      const blocked = new Set<string>();
      let current: ActionResult | null = null;
      let checks: Record<string, boolean> = {};
      let id = 0;
      let expectedEvents = 0;
      manager.onStateChange(() => {
        throw new Error('listener failure');
      });
      const subscribe = () => manager.onStateChange((event) => events.push(event.toState.url));
      let unsubscribe: undefined | (() => void) = subscribe();
      for (const cmd of commands) {
        if (cmd === 'clear') {
          manager.clearHistory();
          history.length = 0;
          expect(manager.getCurrentState()).toBe(current);
          expect(manager.getStateHistory()).toHaveLength(0);
          continue;
        }
        if (cmd === 'toggle') {
          if (!unsubscribe) {
            unsubscribe = subscribe();
            continue;
          }
          unsubscribe();
          unsubscribe = undefined;
          continue;
        }
        if (cmd === 'block') {
          if (current) {
            manager.markBlocked(current, 'blocked');
            blocked.add(current.url);
          }
          continue;
        }
        const url = `/page${cmd.page}`;
        const next = new ActionResult({ url, verifications: { [cmd.key]: cmd.passed } });
        if (cmd.open) next.overlay = new Overlay();
        const changed = current?.url !== url;
        if (changed || (cmd.open && !current?.overlay.isOpen)) {
          history.push(url);
          if (unsubscribe) expectedEvents++;
        }
        if (changed) checks = {};
        checks = Object.fromEntries(Object.entries(checks).filter(([, passed]) => passed));
        checks[cmd.key] = cmd.passed;
        manager.updateState(next);
        expect(manager.getCurrentState()).toBe(next);
        expect(next.verifications).toEqual(checks);
        expect(next.id).toBe(++id);
        expect(manager.isPageBlocked(next)).toBe(blocked.has(url));
        expect(events).toHaveLength(expectedEvents);
        expect(manager.getVisitCount(url)).toBe(history.filter((path) => path === url).length);
        expect(manager.getStateHistory().map((t) => t.toState.url)).toEqual(history);
        current = next;
      }
    })
  );
});

test('distinct paths progress and a repeating suffix eventually triggers loop detection', () => {
  fc.assert(
    fc.property(fc.nat(20), fc.integer({ min: 2, max: 10 }), word, (prefix, period, path) => {
      const manager = new StateManager(null!, null!);
      for (let i = 0; i < prefix; i++) manager.updateState(new ActionResult({ url: `/initial/${i}` }));
      expect(manager.isInDeadLoop()).toBe(false);
      for (let i = 0; i < 2 * period + 4; i++) manager.updateState(new ActionResult({ url: `/${path}/${i % period}` }));
      expect(manager.isInDeadLoop()).toBe(true);
      manager.clearHistory();
      expect(manager.isInDeadLoop()).toBe(false);
    })
  );
});
