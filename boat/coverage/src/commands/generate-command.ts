import { outputPath } from '../../../../src/config.ts';
import { tag } from '../../../../src/utils/logger.ts';
import { relativeToCwd } from '../../../../src/utils/next-steps.ts';
import { coverageDir } from '../recorder.ts';
import { buildCoverageReport, findJournals, journalName, readJournal } from '../report.ts';
import { CoverageCommand } from './coverage-command.ts';

export class GenerateCommand extends CoverageCommand {
  execute(sources: string[], opts: { output?: string }): void {
    const own = findJournals(coverageDir());
    const names = sources.filter((source) => own.some((file) => journalName(file) === source));
    const folders = sources.filter((source) => !names.includes(source));
    const unknown = folders.filter((folder) => !findJournals(folder).length);
    if (unknown.length) throw new Error(`No recorded session found for: ${unknown.join(', ')}`);

    const given = folders.flatMap(findJournals);
    let files = given;
    if (names.length || !folders.length) files = [...own, ...given];
    if (!files.length) {
      tag('warning').log(`No recorded sessions in ${relativeToCwd(coverageDir())}. Explorbot records them while it explores or runs tests.`);
      return;
    }

    let sessions: string[] = [];
    if (names.length) sessions = [...names, ...given.map(journalName)];
    this.save(buildCoverageReport(files.map(readJournal), { sessions }), opts.output || outputPath('reports', 'coverage'));
  }
}
