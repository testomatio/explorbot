import { tag } from '../utils/logger.js';
import { BaseCommand, type Suggestion } from './base-command.js';

export class UiSpecCommand extends BaseCommand {
  name = 'ui-spec';
  description = 'Manage ui-specs: ui-spec init | ui-spec validate';
  suggestions: Suggestion[] = [
    { command: 'ui-spec init', hint: 'create the ui-specs folder with its DSL' },
    { command: 'ui-spec validate', hint: 'check every ui-spec against the DSL' },
  ];

  async execute(args: string): Promise<void> {
    const action = args.trim().split(/\s+/)[0];
    if (action === 'init') return this.init();
    if (action === 'validate') return this.validate();
    tag('error').log(`Unknown ui-spec action: ${action || '(none)'}. Use: ui-spec init | ui-spec validate`);
    this.printSuggestions();
  }

  private init(): void {
    const { path, updated } = this.explorBot.uiSpecTracker().init();
    if (!updated) {
      tag('info').log(`${path} is up to date`);
      return;
    }
    tag('success').log(`Wrote ${path}. Start each ui-spec with: $dsl: ./ui-spec.dsl.yml`);
  }

  private validate(): void {
    const tracker = this.explorBot.uiSpecTracker();
    const files = tracker.files;
    if (files.length === 0) {
      tag('info').log(`No ui-specs in ${tracker.directory}`);
      return;
    }
    const problems = tracker.validate();
    const errors = problems.filter((problem) => problem.severity === 'error').length;
    if (problems.length > 0) tag(errors > 0 ? 'error' : 'warning').log(problems.map((problem) => `${problem.severity.padEnd(8)}${problem}`).join('\n'));
    if (errors > 0) throw new Error(`${errors} error(s) in ${files.length} ui-spec file(s)`);
    tag('success').log(`${files.length} ui-spec file(s) valid`);
  }
}
