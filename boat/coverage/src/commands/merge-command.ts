import { existsSync } from 'node:fs';
import { tag } from '../../../../src/utils/logger.ts';
import { readCoverageFile } from '../coverage-file.ts';
import { mergeCoverageReports, viewsOf } from '../report.ts';
import { CoverageCommand } from './coverage-command.ts';

export class MergeCommand extends CoverageCommand {
  execute(files: string[], opts: { output: string }): void {
    const reports = files.map(readCoverageFile);
    const screenshots = reports.flatMap(viewsOf).filter((view) => view.file);
    const missing = screenshots.filter((view) => !existsSync(view.file!));
    if (missing.length) tag('warning').log(`${missing.length} of ${screenshots.length} screenshots are missing. Keep the screenshots folder next to each coverage file.`);

    this.save(mergeCoverageReports(reports), opts.output);
  }
}
