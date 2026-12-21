import { expect, it } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { testRender } from '@opentui/react/test-utils';
import React from 'react';
import { CrashScreen } from '../../../src/tui/CrashScreen.tsx';
import { TuiTrace } from '../../../src/tui/trace.ts';

function Thrower(): React.ReactNode {
  throw { code: 'NOT_AN_ERROR' };
}

it('shows and traces a crash even when a plain object is thrown', async () => {
  const trace = new TuiTrace(mkdtempSync(path.join(os.tmpdir(), 'tui-trace-')));
  const original = console.error;
  console.error = () => {};
  const setup = await testRender(
    <CrashScreen trace={trace}>
      <Thrower />
    </CrashScreen>,
    { width: 100, height: 20, exitOnCtrlC: false }
  );
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  await setup.renderOnce();
  const frame = setup.captureCharFrame();
  console.error = original;
  setup.renderer.destroy();
  expect(frame).toContain('The screen crashed while drawing');
  expect(frame).toContain('NOT_AN_ERROR');
  expect(readFileSync(trace.file, 'utf8')).toContain('NOT_AN_ERROR');
});
