import { join } from 'node:path';
import { ConfigParser } from '../config.ts';
import { tag } from '../utils/logger.ts';
import { type ArgumentCompletion, BaseCommand, type Suggestion } from './base-command.js';

export class ResearchCommand extends BaseCommand {
  name = 'research';
  description = 'Research current page or navigate to URI and research. Use --deep to explore interactive elements by clicking them. Use --data to include page data.';
  suggestions: Suggestion[] = [
    { command: 'navigate <page>', hint: 'go to another page' },
    { command: 'plan <feature>', hint: 'plan testing' },
  ];
  options = [
    { flags: '--data', description: 'Include page data' },
    { flags: '--deep', description: 'Explore interactive elements by clicking them' },
    { flags: '--no-fix', description: 'Skip fixing research issues' },
  ];

  async execute(args: string): Promise<void> {
    const { opts, args: remaining } = this.parseArgs(args);
    const includeData = !!opts.data;
    const enableDeep = !!opts.deep;
    const noFix = !!opts.noFix;
    const target = remaining.join(' ');

    if (target) {
      await this.explorBot.visit(target);
    }

    const state = this.explorBot.stateManager().getCurrentState();
    if (!state) {
      throw new Error('No active page to research');
    }

    const result = await this.explorBot.agentResearcher().research(state, {
      screenshot: true,
      force: true,
      data: includeData,
      deep: enableDeep,
      fix: !noFix,
      noTimeout: true,
    });

    tag('multiline').log(result);

    if (state.hash) {
      const outputDir = ConfigParser.getInstance().getOutputDir();
      tag('info').log(`Research file: ${join(outputDir, 'research', `${state.hash}.md`)}`);
    }

    if (!enableDeep) {
      this.suggestions = [{ command: 'research <page> --deep', hint: 'analyze page for all expandable elements and interactions' }];
    }
  }

  completeArguments(): ArgumentCompletion[] {
    return this.explorBot
      .stateManager()
      .getKnownUrls()
      .map((url) => ({ value: url }));
  }
}
