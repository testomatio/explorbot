import path from 'node:path';
import chalk from 'chalk';
import { pluralize, tag } from '../../../../src/utils/logger.ts';
import { relativeToCwd } from '../../../../src/utils/next-steps.ts';
import { writeCoverageFile } from '../coverage-file.ts';
import { coveredCount } from '../report.ts';
import type { CoverageReport } from '../schema.ts';

const MAX_PAGES = 15;

export abstract class CoverageCommand {
  protected save(report: CoverageReport, dir: string): void {
    const file = writeCoverageFile(report, path.resolve(dir));
    this.printSummary(report);
    tag('success').log(`Coverage file: ${relativeToCwd(file)}`);
  }

  private printSummary({ coverage, sessions, tests, pages, states, unvisited }: CoverageReport): void {
    const executed = tests.filter((test) => test.result !== 'not run');
    const width = Math.max(0, ...pages.map((page) => page.id.length));
    const counts = [`${coveredCount(coverage)} of ${coverage.total} elements`, count(executed.length, 'test'), count(sessions.length, 'session'), count(states.length, 'state')];
    const lines = [chalk.bold(`Coverage ${coverage.percent}%`) + chalk.dim(`  ${counts.join(', ')}`), ''];
    for (const page of [...pages].sort((a, b) => missed(b.coverage) - missed(a.coverage)).slice(0, MAX_PAGES)) {
      lines.push(`  ${page.id.padEnd(width)}  ${String(page.coverage.percent).padStart(3)}%  ${chalk.dim(`${missed(page.coverage)} to go`)}`);
    }
    if (pages.length > MAX_PAGES) lines.push(chalk.dim(`  and ${pages.length - MAX_PAGES} more pages`));
    if (unvisited.length) lines.push('', chalk.dim(`  Linked pages never opened: ${unvisited.length}`));
    tag('info').log(lines.join('\n'));
  }
}

function count(total: number, noun: string): string {
  return `${total} ${pluralize(total, noun)}`;
}

function missed(counts: CoverageReport['coverage']): number {
  return counts.total - coveredCount(counts);
}
