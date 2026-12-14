import { afterEach, describe, expect, test } from 'bun:test';
import { Command } from 'commander';
import { ReporterOption } from '../../src/commands/options/reporter-option.ts';
import { Reporter } from '../../src/reporter.ts';

function run(args: string[]) {
  const program = new Command();
  program.exitOverride();
  new ReporterOption().register(program);
  program.command('go').action(() => {});
  return program.parseAsync(['bun', 'cli', 'go', ...args]);
}

describe('--reporter option', () => {
  afterEach(() => {
    (Reporter as any).sessionConfig = {};
  });

  test('without the flag leaves the reporter as configured', async () => {
    await run([]);
    expect((Reporter as any).sessionConfig).toEqual({});
  });

  test('bare flag enables the reporter with no extra pipes', async () => {
    await run(['--reporter']);
    expect((Reporter as any).sessionConfig).toEqual({ enabled: true });
  });

  test('pipes list enables matching local reports', async () => {
    await run(['--reporter', 'markdown,github']);
    expect((Reporter as any).sessionConfig).toEqual({ enabled: true, markdown: true });
  });

  test('unknown pipe is rejected', async () => {
    await expect(run(['--reporter', 'slack'])).rejects.toThrow('Unknown reporter pipe: slack');
  });
});
