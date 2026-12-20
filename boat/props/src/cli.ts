import { Command } from 'commander';
import { ConfigParser } from '../../../src/config.ts';
import { PropsTracker } from '../../../src/props-tracker.ts';
import { tag } from '../../../src/utils/logger.ts';

export function createPropsCommands(name = 'props'): Command {
  const cmd = new Command(name);
  cmd.description('Properties of a web app that Explorbot checks while it explores');

  cmd
    .command('init')
    .description('Create the props folder with the props DSL, or update the DSL')
    .option('-p, --path <path>', 'Working directory path')
    .action(async (options) => {
      try {
        const { path, updated } = (await tracker(options.path)).init();
        if (!updated) {
          tag('info').log(`${path} is up to date`);
          return;
        }
        tag('success').log(`Wrote ${path}. Start each props file with: $dsl: ./props.dsl.yml`);
      } catch (error) {
        fail(error);
      }
    });

  cmd
    .command('validate')
    .description('Check every props file against the DSL; exits 1 on errors')
    .option('-p, --path <path>', 'Working directory path')
    .action(async (options) => {
      try {
        const props = await tracker(options.path);
        const files = props.files;
        if (files.length === 0) {
          tag('info').log(`No props files in ${props.directory}`);
          return;
        }
        const problems = props.validate();
        const errors = problems.filter((problem) => problem.severity === 'error').length;
        if (problems.length > 0) tag(errors > 0 ? 'error' : 'warning').log(problems.map((problem) => `${problem.severity.padEnd(8)}${problem}`).join('\n'));
        if (errors > 0) throw new Error(`${errors} error(s) in ${files.length} props file(s)`);
        tag('success').log(`${files.length} props file(s) valid`);
      } catch (error) {
        fail(error);
      }
    });

  return cmd;
}

async function tracker(path?: string): Promise<PropsTracker> {
  await ConfigParser.getInstance().loadConfig({ path: path || process.cwd() });
  return new PropsTracker();
}

function fail(error: unknown): never {
  console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exit(1);
}
