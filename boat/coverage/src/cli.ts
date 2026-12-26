import { Command } from 'commander';
import { ConfigParser } from '../../../src/config.ts';
import { GenerateCommand } from './commands/generate-command.ts';
import { MergeCommand } from './commands/merge-command.ts';

export function createCoverageCommands(name = 'coverage'): Command {
  const cmd = new Command(name);
  cmd.description('Measure which pages and elements the recorded runs have tested');

  cmd
    .command('generate [sources...]')
    .description('Write a coverage file from recorded sessions: all of them, or only the given session names and output folders')
    .option('-o, --output <dir>', 'Folder for coverage.json and its screenshots (default: output/reports/coverage)')
    .option('-p, --path <path>', 'Working directory path')
    .option('-c, --config <path>', 'Path to configuration file')
    .action(async (sources, options) => {
      await run(async () => {
        await ConfigParser.getInstance().loadConfig({ config: options.config, path: options.path || process.cwd() });
        new GenerateCommand().execute(sources, options);
      });
    });

  cmd
    .command('merge <files...>')
    .description('Merge coverage files into one, for example from parallel CI jobs. A session found in several files is counted once')
    .requiredOption('-o, --output <dir>', 'Folder for the merged coverage.json and its screenshots')
    .action(async (files, options) => {
      await run(async () => new MergeCommand().execute(files, options));
    });

  return cmd;
}

async function run(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.error('Failed:', (error as Error).message);
    process.exit(1);
  }
}
