import React from 'react';
import { Stats } from '../../stats.ts';
import { type Peek, type PlanTestView, type PlanView, type SessionArtifact, type TuiStore, expectationStatus, useTui } from '../store.ts';
import { formatElapsed, truncate } from '../../utils/strings.ts';
import { PHASES, SIDEBAR_WIDTH, outcomeIcon, testIcon, theme, windowStart } from '../theme.ts';
import { Connections } from './Connections.tsx';
import { useNow } from './hooks.ts';

const PLAN_ROWS = 14;
const PRODUCED_KINDS = ['tests', 'plans', 'reports', 'research', 'docs'];
const PRODUCED_ROWS = 4;
const TESTS_WIDTH = SIDEBAR_WIDTH - 8;

export function Sidebar({ store, width }: { store: TuiStore; width: number }) {
  useNow(1000);
  const page = useTui(store, (state) => state.page);
  const plan = useTui(store, (state) => state.plan);
  const operation = useTui(store, (state) => state.operation);
  const activity = useTui(store, (state) => state.activity);
  const queue = useTui(store, (state) => state.queue);
  const models = useTui(store, (state) => state.models);
  const artifacts = useTui(store, (state) => state.artifacts);
  const tokens = useTui(store, (state) => state.tokens);
  const connections = useTui(store, (state) => state.connections);
  const peek = useTui(store, (state) => state.peek);
  const toggle = (next: Peek) => {
    if (JSON.stringify(store.get().peek) === JSON.stringify(next)) {
      store.set({ peek: null });
      return;
    }
    store.set({ peek: next });
  };
  const phase = PHASES[useTui(store, (state) => state.phase)];
  const inner = width - 3;

  return (
    <scrollbox width={width} flexShrink={0} border={['left']} borderColor={theme.border} paddingLeft={1} paddingRight={1}>
      <Section title="PAGE">
        {!page && <text fg={theme.dim}>no page yet</text>}
        {page?.title && <text fg={theme.text}>{truncate(page.title, inner)}</text>}
        {page && <text fg={theme.dim}>{truncate(page.path || page.url, inner)}</text>}
        {page?.h1 && page.h1 !== page.title && <text fg={theme.dim}>{truncate(`h1 · ${page.h1}`, inner)}</text>}
        {page?.region && <text fg={theme.accent2}>{truncate(`◧ ${page.region}`, inner)}</text>}
      </Section>

      <Section title="NOW">
        <text>
          <span fg={phase.color}>{phase.label.trim()}</span>
          {operation && <span fg={theme.dim}>{`  ${formatElapsed(Date.now() - operation.startedAt)}`}</span>}
        </text>
        {operation && <text fg={theme.text}>{truncate(operation.label, inner)}</text>}
        {operation && activity && (
          <text fg={theme.dim} wrapMode="word">
            {activity}
          </text>
        )}
        {queue.map((item, index) => (
          <text key={`q${index}`} fg={theme.warning}>
            {truncate(`⏵ ${item}`, inner)}
          </text>
        ))}
      </Section>

      {plan && <TestsSection plan={plan} peek={peek} onOpen={toggle} />}

      {artifacts.length > 0 && <ProducedSection artifacts={artifacts} peek={peek} onOpen={toggle} />}

      <Section title="SESSION">
        <text fg={theme.dim}>{`${Stats.sessionName} · ${formatElapsed(Date.now() - Stats.startTime)}`}</text>
        <text fg={theme.dim}>{`tokens ${Stats.humanizeTokens(tokens)} · tests ${Stats.tests} · plans ${Stats.plans}`}</text>
        {Object.entries(models).map(([role, model]) => (
          <text key={role}>
            <span fg={theme.muted}>{role.replace('Model', '').padEnd(9)}</span>
            <span fg={theme.text}>{truncate(model, inner - 9)}</span>
          </text>
        ))}
      </Section>

      {connections.length > 0 && (
        <Section title="CONNECTED">
          <Connections connections={connections} width={inner} nameWidth={12} />
        </Section>
      )}
    </scrollbox>
  );
}

function TestsSection({ plan, peek, onOpen }: { plan: PlanView; peek: Peek | null; onOpen: (peek: Peek) => void }) {
  const finished = plan.tests.filter((test) => test.result);
  const passed = finished.filter((test) => test.result === 'passed').length;
  const failed = finished.filter((test) => test.result === 'failed').length;
  const runningIndex = plan.tests.findIndex((test) => test.status === 'in_progress');
  const start = windowStart(Math.max(0, runningIndex), plan.tests.length, PLAN_ROWS);
  const visible = plan.tests.slice(start, start + PLAN_ROWS);
  let borderColor = theme.border;
  if (runningIndex >= 0) borderColor = theme.accent;
  let title = ` TESTS ${finished.length}/${plan.tests.length} `;
  if (passed) title += `✓${passed} `;
  if (failed) title += `✗${failed} `;
  return (
    <box flexDirection="column" border borderStyle="rounded" borderColor={borderColor} title={title} titleAlignment="left" paddingLeft={1} paddingRight={1} marginBottom={1} flexShrink={0}>
      <text fg={theme.text} wrapMode="none">
        {truncate(plan.title, TESTS_WIDTH)}
      </text>
      {start > 0 && <text fg={theme.muted}>{`  ↑ ${start} more`}</text>}
      {visible.map((test) => (
        <TestRow key={test.index} test={test} open={peek?.type === 'test' && peek.index === test.index} onOpen={() => onOpen({ type: 'test', index: test.index })} />
      ))}
      {start + PLAN_ROWS < plan.tests.length && <text fg={theme.muted}>{`  ↓ ${plan.tests.length - start - PLAN_ROWS} more · ctrl+e`}</text>}
      <text fg={theme.muted}>click a test to read it</text>
    </box>
  );
}

function TestRow({ test, open, onOpen }: { test: PlanTestView; open: boolean; onOpen: () => void }) {
  const icon = testIcon(test);
  const running = test.status === 'in_progress';
  let fg = theme.dim;
  if (running || open) fg = theme.text;
  let bg = 'transparent';
  if (running) bg = theme.selection;
  if (open) bg = theme.panelAlt;
  return (
    <box flexDirection="column" backgroundColor={bg} onMouseUp={onOpen} flexShrink={0}>
      <text wrapMode="none">
        <span fg={icon.color}>{`${icon.icon} `}</span>
        <span fg={fg}>{truncate(test.scenario, TESTS_WIDTH - 2)}</span>
      </text>
      {running &&
        test.expected.map((expectation) => {
          const outcome = outcomeIcon(expectationStatus(test, expectation));
          return (
            <text key={expectation} wrapMode="none">
              <span fg={outcome.color}>{`  ${outcome.icon} `}</span>
              <span fg={theme.dim}>{truncate(expectation, TESTS_WIDTH - 4)}</span>
            </text>
          );
        })}
    </box>
  );
}

function ProducedSection({ artifacts, peek, onOpen }: { artifacts: SessionArtifact[]; peek: Peek | null; onOpen: (peek: Peek) => void }) {
  const groups = PRODUCED_KINDS.map((kind) => ({ kind, items: artifacts.filter((artifact) => artifact.kind === kind).reverse() })).filter((group) => group.items.length > 0);
  return (
    <Section title="PRODUCED">
      {groups.map((group) => (
        <box key={group.kind} flexDirection="column" flexShrink={0}>
          <text fg={theme.accent2}>{`${group.kind} · ${group.items.length}`}</text>
          {group.items.slice(0, PRODUCED_ROWS).map((artifact) => {
            const open = peek?.type === 'artifact' && peek.path === artifact.path;
            let bg = 'transparent';
            if (open) bg = theme.panelAlt;
            return (
              <box key={artifact.path} backgroundColor={bg} onMouseUp={() => onOpen({ type: 'artifact', kind: artifact.kind, path: artifact.path, title: artifact.title })} flexShrink={0}>
                <text fg={theme.dim} wrapMode="none">
                  {truncate(`  ${artifact.title}`, SIDEBAR_WIDTH - 4)}
                </text>
              </box>
            );
          })}
        </box>
      ))}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <box flexDirection="column" marginBottom={1} flexShrink={0}>
      <text fg={theme.muted}>{title}</text>
      {children}
    </box>
  );
}
