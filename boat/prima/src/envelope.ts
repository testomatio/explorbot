import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SettledExpectation } from '../../../src/test-plan.ts';

export const STATUS_FILE = 'status.json';

const ARTIFACT_FILES = { aria: 'aria.yml', html: 'page.html', screenshot: 'page.png', network: 'network.jsonl', video: 'video.webm' };

export const VIDEO_FILE = ARTIFACT_FILES.video;

export const STEP_FILES = { aria: 'aria.yaml', html: 'html', diff: 'diff.yaml' };

const EXPECTATION_LABELS = {
  passed: 'PASSED       ',
  failed: 'FAILED       ',
  unverified: 'not verified ',
  contradiction: 'CONTRADICTION',
};

const VERDICT_LABELS = { passed: 'PASSED', failed: 'FAILED', inconclusive: 'INCONCLUSIVE' };

export interface InstanceInfo {
  name: string;
  tabs: number;
  startedAgo?: string;
  attached?: string;
  others: Array<{ name: string; tabs: number }>;
}

export interface EnvelopeData {
  ok: boolean;
  verdict?: Verdict;
  command: string;
  purpose?: { text: string; number: string };
  used?: string[];
  page: { url: string; previousUrl?: string; redirectedFrom?: string; title: string; state: string; visits: number };
  overlay?: string;
  changes?: string | null;
  steps?: Array<{ label: string; ok: boolean; unconfirmed?: boolean; proof: string; state?: number; at?: number }>;
  states?: Array<{ url: string; aria: string }>;
  expectations?: SettledExpectation[];
  warning?: string;
  stepFiles?: string;
  value?: string;
  answer?: string;
  pageIssues?: string[];
  research?: string;
  assertions?: Array<{ code: string; passed: boolean; proof: string[]; error?: string }>;
  failure?: { error: string; compactAria?: string };
  instance: InstanceInfo;
  status?: string;
  artifacts?: ArtifactPaths;
  history?: { purpose: string; commands: HistoryEntry[] };
}

export function renderEnvelope(data: EnvelopeData): string {
  const sections = [
    renderResult(data),
    renderPage(data),
    renderValue(data),
    renderChanges(data),
    renderSteps(data),
    renderStates(data),
    renderExpectations(data),
    renderWarning(data),
    renderOutcome(data),
    renderPageIssues(data),
    ...renderFailure(data),
    renderHistory(data),
    renderInstance(data),
    renderArtifacts(data),
  ];
  return sections.filter((section) => section).join('\n\n');
}

export function writeArtifacts(dir: string, snapshot: { aria: string | null; html: string | null; screenshot?: Buffer; requests: unknown[] }): ArtifactPaths {
  mkdirSync(dir, { recursive: true });
  const paths: ArtifactPaths = {};

  if (snapshot.aria) {
    paths.aria = path.resolve(dir, ARTIFACT_FILES.aria);
    writeFileSync(paths.aria, snapshot.aria, 'utf-8');
  }

  if (snapshot.html) {
    paths.html = path.resolve(dir, ARTIFACT_FILES.html);
    writeFileSync(paths.html, snapshot.html, 'utf-8');
  }

  if (snapshot.screenshot) {
    paths.screenshot = path.resolve(dir, ARTIFACT_FILES.screenshot);
    writeFileSync(paths.screenshot, snapshot.screenshot);
  }

  if (!snapshot.requests.length) return paths;

  paths.network = path.resolve(dir, ARTIFACT_FILES.network);
  writeFileSync(paths.network, snapshot.requests.map((request) => `${JSON.stringify(request)}\n`).join(''), 'utf-8');
  return paths;
}

export function readArtifacts(dir: string): ArtifactPaths {
  const paths: ArtifactPaths = {};
  if (existsSync(path.resolve(dir, ARTIFACT_FILES.aria))) paths.aria = path.resolve(dir, ARTIFACT_FILES.aria);
  if (existsSync(path.resolve(dir, ARTIFACT_FILES.html))) paths.html = path.resolve(dir, ARTIFACT_FILES.html);
  if (existsSync(path.resolve(dir, ARTIFACT_FILES.screenshot))) paths.screenshot = path.resolve(dir, ARTIFACT_FILES.screenshot);
  if (existsSync(path.resolve(dir, ARTIFACT_FILES.network))) paths.network = path.resolve(dir, ARTIFACT_FILES.network);
  if (existsSync(path.resolve(dir, ARTIFACT_FILES.video))) paths.video = path.resolve(dir, ARTIFACT_FILES.video);

  const recorded = [...Object.values(ARTIFACT_FILES), STATUS_FILE];
  const files = readdirSync(dir)
    .filter((entry) => !recorded.includes(entry))
    .sort();
  if (files.length) paths.files = files;
  return paths;
}

function renderResult(data: EnvelopeData): string {
  const lines = [`ok: ${data.ok}`, `command: ${data.command}`];
  if (data.verdict) lines.unshift(verdictLine(data.verdict));
  if (data.purpose) lines.push(`purpose: ${data.purpose.text} #${data.purpose.number}`);
  if (data.used?.length) lines.push(`used: ${data.used.join('; ')}`);
  return section('Result', lines.join('\n'));
}

function renderPage(data: EnvelopeData): string {
  const { url, previousUrl, redirectedFrom, title, state, visits } = data.page;
  const urlLabel = `url: ${url}`;
  const stateLabel = `state: ${state}`;
  const width = Math.max(urlLabel.length, stateLabel.length) + 3;
  let changedMarker = '';
  if (previousUrl && previousUrl !== url) changedMarker = `(changed: ${previousUrl} → ${url})`;
  if (redirectedFrom) changedMarker = `(redirected: ${redirectedFrom} → ${url})`;
  const lines = [align(urlLabel, changedMarker, width), `title: ${title}`, align(stateLabel, `(visit #${visits})`, width)];
  if (data.overlay) lines.push(`overlay: ${data.overlay}`);
  return section('Page', lines.join('\n'));
}

function renderValue(data: EnvelopeData): string | null {
  if (data.value === undefined) return null;
  return section('Value', data.value);
}

function renderChanges(data: EnvelopeData): string | null {
  if (data.changes === undefined || data.changes === null) return null;
  return section('Changes', data.changes);
}

function renderSteps(data: EnvelopeData): string | null {
  if (!data.steps?.length) return null;

  const lines: string[] = [];
  data.steps.forEach((step, index) => {
    let mark = 'FAIL';
    if (step.ok) mark = 'ok  ';
    if (step.unconfirmed) mark = '??  ';
    let label = step.label;
    if (step.at !== undefined) label = `@${step.at.toFixed(1)}s ${label}`;
    if (step.state) label += `  // state ${step.state}`;
    lines.push(`${index + 1}. ${mark} ${label}`);
    for (const line of (step.proof || '').split('\n').filter(Boolean)) lines.push(`      ${line}`);
  });
  if (data.steps.some((step) => step.at !== undefined)) lines.push('', `@ is seconds into this command's ${VIDEO_FILE}`);
  if (data.stepFiles) lines.push('', `page after each step: ${data.stepFiles}/<n>-<step>.{${Object.values(STEP_FILES).join(',')}}`);
  return section('Steps', lines.join('\n'));
}

function renderStates(data: EnvelopeData): string | null {
  if (!data.states?.length) return null;
  return section('States', data.states.map((state, index) => `${index + 1}. ${state.url}\n   aria: ${state.aria || 'not captured'}`).join('\n'));
}

function renderExpectations(data: EnvelopeData): string | null {
  if (!data.expectations?.length) return null;

  const lines: string[] = [];
  data.expectations.forEach((expectation, index) => {
    lines.push(`${index + 1}. ${EXPECTATION_LABELS[expectation.status]} ${expectation.text}`);
    if (expectation.resolution) lines.push(`      resolved: ${expectation.resolution}`);
    if (expectation.status === 'passed' && !expectation.resolution) return;
    for (const line of (expectation.evidence || '').split('\n').filter(Boolean)) lines.push(`      ${line}`);
  });
  return section('Expected outcomes', lines.join('\n'));
}

function renderWarning(data: EnvelopeData): string | null {
  if (!data.warning) return null;
  return section('Warning', data.warning);
}

function renderOutcome(data: EnvelopeData): string | null {
  if (data.answer) return section('Answer', data.answer);
  if (data.research) return section('Research', data.research);
  if (!data.assertions) return null;

  if (!data.assertions.length) return section('Assertions', 'none ran — no assertion could express this claim, so nothing was checked against the page');

  const lines = data.assertions.map((assertion) => {
    const code = assertion.code
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('//'))
      .join(' ');
    if (assertion.passed) return `${code}  => PASSED`;
    const reason = assertion.error?.split('\n').find(Boolean);
    if (!reason) return `${code}  => FAILED`;
    return `${code}  => FAILED\n      ${reason}`;
  });

  const proof = data.assertions.flatMap((assertion) => assertion.proof);
  if (proof.length) lines.push('', 'playwright:', ...proof);

  return section('Assertions', lines.join('\n'));
}

function renderPageIssues(data: EnvelopeData): string | null {
  if (!data.pageIssues?.length) return null;
  return section('Page issues', ['Noticed on the page while running, outside any step:', ...data.pageIssues.map((issue) => `- ${issue}`)].join('\n'));
}

function renderFailure(data: EnvelopeData): Array<string | null> {
  if (!data.failure) return [];
  return [section('Failure', `error: ${data.failure.error}`), renderCompactAria(data.failure.compactAria)];
}

function renderCompactAria(compactAria?: string): string | null {
  if (!compactAria) return null;
  return section('Current page (compact ARIA)', compactAria);
}

function renderHistory(data: EnvelopeData): string | null {
  if (!data.history) return null;
  const title = `History: ${data.history.purpose}`;
  if (!data.history.commands.length) return section(title, 'no command has run with this purpose yet');

  const width = Math.max(...Object.values(VERDICT_LABELS).map((label) => label.length));
  const lines: string[] = [];
  for (const command of data.history.commands) {
    lines.push(`#${command.number} ${VERDICT_LABELS[command.verdict].padEnd(width)} ${command.title}  ${command.hash}`);
    if (command.detail) lines.push(`      ${command.detail}`);
  }
  lines.push('', 'full output of one: prima status <hash>');
  return section(title, lines.join('\n'));
}

function verdictLine(verdict: Verdict): string {
  if (!verdict.reason) return `verdict: ${VERDICT_LABELS[verdict.status]}`;
  return `verdict: ${VERDICT_LABELS[verdict.status]} — ${verdict.reason}`;
}

function renderInstance(data: EnvelopeData): string | null {
  const instance = data.instance;
  const parts = [`${instance.name} (${tabsLabel(instance.tabs)})`, browserLine(instance)];
  if (instance.others.length) parts.push(`other instances: ${instance.others.map((other) => `${other.name} (${tabsLabel(other.tabs)})`).join(', ')}`);
  if (data.status) parts.push(`details: prima status ${data.status}`);
  return section('Instance', parts.join(' | '));
}

function browserLine(instance: InstanceInfo): string {
  if (instance.attached) return `attached to ${instance.attached}`;
  if (instance.startedAgo) return `running, started ${instance.startedAgo} ago`;
  if (instance.tabs > 0) return 'running';
  return 'not running';
}

function tabsLabel(tabs: number): string {
  if (tabs === 1) return '1 tab';
  return `${tabs} tabs`;
}

export function renderArtifacts(data: EnvelopeData): string | null {
  if (!data.artifacts) return null;
  const lines: string[] = [];
  if (data.artifacts.aria) lines.push(`aria:       ${data.artifacts.aria}`);
  if (data.artifacts.html) lines.push(`html:       ${data.artifacts.html}`);
  if (data.artifacts.screenshot) lines.push(`screenshot: ${data.artifacts.screenshot}`);
  if (data.artifacts.network) lines.push(`network:    ${data.artifacts.network}`);
  if (data.artifacts.video) lines.push(`video:      ${data.artifacts.video}`);
  if (data.artifacts.files?.length) lines.push(`also here:  ${data.artifacts.files.join(', ')}`);
  if (!lines.length) return null;
  return section('Artifacts', lines.join('\n'));
}

function align(label: string, marker: string, width: number): string {
  if (!marker) return label;
  return `${label.padEnd(width)}${marker}`;
}

function section(title: string, body: string): string {
  return `### ${title}\n${body}`;
}

export interface ArtifactPaths {
  aria?: string;
  html?: string;
  screenshot?: string;
  network?: string;
  video?: string;
  files?: string[];
}

export interface Verdict {
  status: keyof typeof VERDICT_LABELS;
  reason?: string;
}

export interface HistoryEntry {
  number: string;
  verdict: Verdict['status'];
  title: string;
  hash: string;
  detail?: string;
}
