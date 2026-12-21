import chalk from 'chalk';
import { providerChoices, recommendedAIConfig } from '../config.js';
import { tag } from '../utils/logger.js';
import { type ArgumentCompletion, BaseCommand } from './base-command.js';

export class ModelCommand extends BaseCommand {
  name = 'model';
  description = 'Switch AI provider or model for this session: /model <provider> or /model <provider>/<model-id>';
  aliases = ['models', 'provider'];

  async execute(args: string): Promise<void> {
    const spec = args.trim();
    if (!spec) {
      tag('info').log(this.describe());
      return;
    }

    const choice = providerChoices().find((candidate) => candidate.provider === spec.split('/')[0]);
    if (choice?.envKey && !choice.hasKey) {
      throw new Error(`${choice.envKey} is not set. Create a key at ${choice.keyUrl} and export it before starting explorbot`);
    }

    tag('info').log(`Switching models to ${spec}...`);
    const ai = await recommendedAIConfig(spec);
    const aiProvider = this.explorBot.getProvider();
    await aiProvider.useModels(ai);
    const lines = Object.entries(aiProvider.getConfiguredModels()).map(([role, model]) => `  ${role.padEnd(14)} ${model}`);
    tag('success').log(`Using ${spec}\n${lines.join('\n')}`);
  }

  completeArguments(): ArgumentCompletion[] {
    return providerChoices()
      .filter((choice) => choice.hasKey)
      .map((choice) => ({ value: choice.provider, display: `${choice.provider} ${choice.models.model}` }));
  }

  private describe(): string {
    const current = this.explorBot.getProvider().getConfiguredModels();
    const lines = [chalk.bold('Current models:')];
    for (const [role, model] of Object.entries(current)) lines.push(`  ${role.padEnd(14)} ${model}`);
    lines.push('', chalk.bold('Providers:'));
    for (const choice of providerChoices()) {
      let status = chalk.dim(`export ${choice.envKey} to use`);
      if (choice.hasKey) status = chalk.green('ready');
      if (!choice.bundled) status = chalk.dim('not bundled');
      lines.push(`  ${choice.provider.padEnd(12)} ${(choice.models.model || '').padEnd(32)} ${status}`);
    }
    lines.push('', chalk.dim('Switch with /model <provider> or /model <provider>/<model-id>'));
    return lines.join('\n');
  }
}
