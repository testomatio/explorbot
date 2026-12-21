import { expect, it } from 'bun:test';
import { createSandboxedBashTool } from '../../src/ai/bash-sandbox.ts';

it('runs commands over the given files without freezing process globals', async () => {
  const toolkit = await createSandboxedBashTool({ destination: '/', files: { 'docs/guide.md': '# Guide\nhello sandbox' } });
  const descriptor = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit');
  let writableDuringCommand = true;
  const probe = setInterval(() => {
    if (Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')?.writable === false) writableDuringCommand = false;
  }, 0);
  const result: any = await toolkit.bash.execute?.({ command: 'cat /docs/guide.md && ls /docs' }, { toolCallId: 't', messages: [] } as any);
  clearInterval(probe);
  expect(result.stdout).toContain('hello sandbox');
  expect(result.stdout).toContain('guide.md');
  expect(writableDuringCommand).toBe(true);
  expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(descriptor);
});
