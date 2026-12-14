import type { ReporterConfig } from '../../config.js';
import { Reporter } from '../../reporter.js';
import { BaseOption } from './base-option.js';

const PIPES = ['html', 'markdown', 'github'];

export class ReporterOption extends BaseOption {
  flags = '--reporter [pipes]';
  description = `Enable the reporter for this run without TESTOMATIO or config changes. Optional comma-separated pipes: ${PIPES.join(', ')} (github posts to the PR and needs GH_PAT)`;

  protected apply(options: Record<string, any>): void {
    if (!options.reporter) return;
    const pipes = String(options.reporter)
      .split(',')
      .map((pipe) => pipe.trim())
      .filter((pipe) => pipe && pipe !== 'true');
    const unknown = pipes.filter((pipe) => !PIPES.includes(pipe));
    if (unknown.length > 0) throw new Error(`Unknown reporter pipe: ${unknown.join(', ')}. Available: ${PIPES.join(', ')}`);
    const config: ReporterConfig = { enabled: true };
    if (pipes.includes('html')) config.html = true;
    if (pipes.includes('markdown')) config.markdown = true;
    Reporter.enableForSession(config);
  }
}
