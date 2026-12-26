import { z } from 'zod';
import { TestResult, TestStatus } from '../../../src/test-plan.ts';

const count = z.int().nonnegative();
const time = z.int().describe('Unix time in milliseconds');
const size = z.tuple([z.int(), z.int()]).describe('[width, height] in screenshot pixels');
const box = z.tuple([z.int(), z.int(), z.int(), z.int()]).describe('[x, y, width, height] in screenshot pixels');
const action = z.enum(['click', 'fill', 'select', 'upload', 'check']).describe('How the element was used; "check" is a passed assertion');
const sessionCounts = z.record(z.string(), count).describe('Session name to its count');

const levelCounts = z.object({
  total: count.describe('Elements that count, so without the skipped ones'),
  tested: count.describe('Used by a test'),
  checked: count.describe('Only asserted by a test'),
  explored: count.describe('Only used outside of tests'),
  untested: count.describe('Never used'),
  percent: z.int().min(0).max(100).describe('Share of tested and checked elements'),
});

const elementFields = {
  key: z.string().describe('Identity of the element on its page, the same in every session'),
  role: z.string().describe('ARIA role'),
  name: z.string().describe('Accessible name'),
  area: z.string().describe('Part of the page that holds the element, such as a landmark or a dialog'),
  target: z.string().optional().describe('Page a link leads to'),
  unnamed: z.boolean().optional().describe('The element has no accessible name'),
};

const stateFields = {
  key: z.string().describe('Identity of the state: page, main heading and open region'),
  query: z.string().describe('Query parameters that belong to the state, empty when there are none'),
  page: z.string().describe('Page id'),
  url: z.string().describe('Full address where the state was seen'),
  title: z.string(),
  h1: z.string(),
  region: z.string().optional().describe('Open dialog or panel'),
};

export const CoverageReportSchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.string().describe('ISO date'),
    baseUrl: z.string().optional(),
    coverage: levelCounts.describe('Totals of the whole file'),

    sessions: z.array(
      z.object({
        name: z.string(),
        mode: z.string().optional().describe('Explorbot command that ran, such as explore or test'),
        baseUrl: z.string().optional(),
        startedAt: time,
        endedAt: time,
      })
    ),

    tests: z.array(
      z.object({
        id: z.string().describe('"<session>#<number>", empty for a planned test that was not run'),
        scenario: z.string(),
        plan: z.string().optional().describe('Title of the plan'),
        priority: z.string().optional(),
        url: z.string().optional().describe('Start page'),
        session: z.string(),
        result: z.enum([...Object.values(TestResult), 'unfinished', 'not run']),
        startedAt: time.optional(),
        durationMs: count.optional(),
      })
    ),

    pages: z.array(
      z.object({
        id: z.string().describe('Address without host and query, with ids replaced by {id}'),
        title: z.string(),
        examples: z.array(z.string()).describe('Real addresses of this page'),
        visits: count,
        sessions: sessionCounts,
        tests: z.array(z.string()).describe('Ids of tests that visited the page'),
        coverage: levelCounts.describe('Only elements of this page, without the shared layout'),
      })
    ),

    states: z.array(
      z.object({
        id: z.string().describe('Valid only inside this file'),
        ...stateFields,
        visits: count,
        hashes: z.array(z.string()).describe('Explorbot state hashes, the names of experience and research files'),
        sessions: sessionCounts,
        tests: z.array(z.string()).describe('Ids of tests that reached the state'),
        elements: z.array(z.string()).describe('Ids of elements shown in the state'),
        views: z
          .array(
            z.object({
              file: z.string().optional().describe('Screenshot, relative to the coverage file'),
              session: z.string().optional().describe('Session that took the screenshot'),
              takenAt: time.optional(),
              size,
              boxes: z.array(z.object({ element: z.string().describe('Element id'), box })),
            })
          )
          .min(1)
          .describe('Screenshots that together show the elements; one view without a file when there is no screenshot'),
      })
    ),

    elements: z.array(
      z.object({
        id: z.string().describe('Valid only inside this file'),
        page: z.string().describe('Page id, or "shared layout" for an element found on most pages'),
        ...elementFields,
        count: count.describe('Most copies seen on a page at once, such as rows of a table'),
        level: z.enum(['tested', 'checked', 'explored', 'untested']),
        skip: z.enum(['external', 'disabled']).optional().describe('Why the element is left out of the coverage'),
        pages: z
          .array(
            z.object({
              id: z.string().describe('Page id'),
              count: count.describe('Most copies seen on this page at once'),
              disabled: z.boolean().optional().describe('Never seen enabled on this page'),
              sessions: sessionCounts.describe('Session name to how often the element was seen here'),
            })
          )
          .describe('Real pages that show the element'),
        hits: z
          .array(
            z.object({
              action,
              page: z.string().describe('Page id'),
              session: z.string(),
              test: z.string().optional().describe('Test id, absent when used outside of a test'),
              count,
            })
          )
          .describe('Every use of the element'),
      })
    ),

    transitions: z.array(
      z.object({
        from: z.string().describe('State id'),
        to: z.string().describe('State id'),
        label: z.string().describe('Action that led there, empty when the page was opened by its address'),
        count,
        sessions: sessionCounts,
      })
    ),

    assertions: z.array(
      z.object({
        page: z.string().describe('Page id'),
        label: z.string().describe('Assertion with its target'),
        count,
        tests: z.array(z.string()).describe('Test ids'),
        sessions: sessionCounts,
      })
    ),

    unvisited: z.array(
      z.object({
        id: z.string().describe('Page id'),
        links: z.array(z.string()).describe('Ids of elements that link to the page'),
        from: z.array(z.string()).describe('Ids of pages that hold those links'),
      })
    ),
  })
  .describe('Coverage file: coverage.json, written by "coverage generate" and "coverage merge"');

const element = z.object({
  ...elementFields,
  external: z.boolean().optional().describe('Link to another site'),
  disabled: z.boolean().optional(),
});

export const CoverageRecordSchema = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('session'),
        ts: time,
        version: z.literal(1),
        name: z.string(),
        mode: z.string().optional(),
        baseUrl: z.string().optional(),
      })
      .describe('First line of a recording'),

    z
      .object({
        type: z.literal('inventory'),
        ts: time,
        id: z.string(),
        elements: z.array(element.extend({ count, boxes: z.array(box) })),
      })
      .describe('Interactive elements of a page, written once and shared by states that show the same ones'),

    z
      .object({
        type: z.literal('state'),
        ts: time,
        ...stateFields,
        hash: z.string().optional().describe('Explorbot state hash'),
        size,
        inventory: z.string().describe('Inventory id'),
        shot: z.string().optional().describe('Screenshot, relative to the recording'),
      })
      .describe('The page as it looked after an action'),

    z
      .object({
        type: z.literal('hit'),
        ts: time,
        action,
        page: z.string().describe('Page id'),
        test: z.int().optional().describe('Test id, absent when used outside of a test'),
        label: z.string().optional().describe('Assertion with its target'),
        element: element.optional().describe('Absent for an assertion that is not about one element'),
      })
      .describe('One use of an element or one passed assertion'),

    z
      .object({
        type: z.literal('test'),
        ts: time,
        id: z.int().describe('Number of the test in this session'),
        scenario: z.string(),
        status: z.enum(TestStatus),
        result: z.enum(TestResult).nullish(),
        priority: z.string().optional(),
        url: z.string().optional().describe('Start page'),
        plan: z.string().optional().describe('Title of the plan'),
      })
      .describe('A test changed its status'),

    z
      .object({
        type: z.literal('plan'),
        ts: time,
        title: z.string(),
        tests: z.array(z.object({ scenario: z.string(), priority: z.string().optional() })),
      })
      .describe('Planned tests, to tell which were not run'),
  ])
  .describe('Recording: one line of output/coverage/<session>.jsonl');

export type CoverageReport = z.infer<typeof CoverageReportSchema>;
export type CoverageSession = CoverageReport['sessions'][number];
export type CoverageTest = CoverageReport['tests'][number];
export type CoverageState = CoverageReport['states'][number];
export type CoverageView = CoverageState['views'][number];
export type CoverageItem = CoverageReport['elements'][number];
export type CoverageHit = CoverageItem['hits'][number];
export type UnvisitedPage = CoverageReport['unvisited'][number];
export type LevelCounts = z.infer<typeof levelCounts>;
export type SessionCounts = z.infer<typeof sessionCounts>;

export type CoverageRecord = z.infer<typeof CoverageRecordSchema>;
export type StateRecord = Extract<CoverageRecord, { type: 'state' }>;
export type HitRecord = Extract<CoverageRecord, { type: 'hit' }>;
export type TestRecord = Extract<CoverageRecord, { type: 'test' }>;
export type CoverageElement = z.infer<typeof element>;
export type CoverageGroup = Extract<CoverageRecord, { type: 'inventory' }>['elements'][number];
export type CoverageAction = z.infer<typeof action>;
export type Box = z.infer<typeof box>;
