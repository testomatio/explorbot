import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ActionResult } from '../../src/action-result.ts';
import { ConfigParser } from '../../src/config.ts';
import { ExperienceTracker } from '../../src/experience-tracker.ts';
import { KnowledgeTracker } from '../../src/knowledge-tracker.ts';
import { normalizeUrl } from '../../src/state-manager.ts';
import { mdq } from '../../src/utils/markdown-query.ts';
import { Overlay } from '../../src/utils/overlay.ts';
import { url, fc, label, route, word } from './generators.ts';

const root = mkdtempSync(join(tmpdir(), 'explorbot-trackers-'));
const dir = join(root, 'knowledge');
const experience = join(root, 'experience');

beforeAll(() => {
  ConfigParser.setupTestConfig();
  const config = ConfigParser.getInstance().getConfig();
  config.dirs = { ...config.dirs, knowledge: dir, experience, output: join(root, 'output') };
});
afterAll(() => {
  ConfigParser.resetForTesting();
  rmSync(root, { recursive: true, force: true });
});

test('absolute and relative observations normalize alike without losing search or fragment', () => {
  fc.assert(
    fc.property(url, (path) => {
      expect(normalizeUrl(`https://example.org${path}`)).toBe(normalizeUrl(path));
      expect(normalizeUrl(normalizeUrl(path))).toBe(normalizeUrl(path));
    })
  );
});

test('page and endpoint knowledge use independent glob scopes', () => {
  fc.assert(
    fc.property(word, word, route, (path, id, other) => {
      withTrackers((knowledge, _experience, dir) => {
        writeFileSync(join(dir, 'page.md'), `---\nurl: /${path}/*\n---\nPage`);
        writeFileSync(join(dir, 'api.md'), `---\nendpoint: /${path}/*\n---\nAPI`);
        const url = `/${path}/${id}`;
        const state = new ActionResult({ url });
        expect(knowledge.getRelevantKnowledge(state).map((k) => k.content.trim())).toEqual(['Page']);
        expect(knowledge.getEndpointKnowledge(url).map((k) => k.content.trim())).toEqual(['API']);
        expect(knowledge.getRelevantKnowledge(new ActionResult({ url: `/other-${path}${other}` }))).toEqual([]);
        expect(knowledge.getEndpointKnowledge(`/other-${path}${other}`)).toEqual([]);
      });
    })
  );
});

test('saved flows deduplicate, reload and respect page, region and root boundaries', () => {
  fc.assert(
    fc.property(route, word, label, (url, name, title) => {
      withTrackers((knowledge, tracker) => {
        const overlay = new Overlay({ name, root: `#${name}` });
        const state = new ActionResult({ url, overlay });
        const body = `## FLOW: Open ${title}\n\n* Select ${title}\n\n---`;
        tracker.writeFlow(state, body);
        tracker.writeFlow(state, body);
        const reloaded = new ExperienceTracker(knowledge);
        const files = reloaded.getRelevantExperience(state);
        expect(files).toHaveLength(1);
        expect(mdq(files[0].content).query('section2').count()).toBe(1);
        expect(files[0].content).toContain(title);
        for (const data of [{ url }, { url: `/elsewhere${url}`, overlay }, { url, overlay: new Overlay({ ...overlay, name: `other-${name}` }) }, { url, overlay: new Overlay({ ...overlay, root: `#other-${name}` }) }]) {
          expect(reloaded.getRelevantExperience(new ActionResult(data))).toEqual([]);
        }
      });
    })
  );
});

test('knowledge flags independently disable experience reading and writing', () => {
  fc.assert(
    fc.property(route, fc.boolean(), fc.boolean(), (url, reading, writing) => {
      withTrackers((knowledge, tracker, dir) => {
        writeFileSync(join(dir, 'rules.md'), `---\nurl: ${url}\nnoExperienceReading: ${reading}\nnoExperienceWriting: ${writing}\n---\nRules`);
        const state = new ActionResult({ url });
        tracker.writeFlow(state, '## FLOW: Open details\n\n* Select item\n\n---');
        expect(tracker.getAllExperience()).toHaveLength(Number(!writing));
        expect(tracker.getRelevantExperience(state)).toHaveLength(Number(!reading && !writing));
      });
    })
  );
});

function withTrackers(run: (knowledge: KnowledgeTracker, experience: ExperienceTracker, dir: string) => void) {
  try {
    const knowledge = new KnowledgeTracker();
    run(knowledge, new ExperienceTracker(knowledge), dir);
  } finally {
    for (const path of [dir, experience]) rmSync(path, { recursive: true, force: true });
  }
}
