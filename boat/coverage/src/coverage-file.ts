import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { viewsOf } from './report.ts';
import { type CoverageReport, CoverageReportSchema } from './schema.ts';

export function readCoverageFile(file: string): CoverageReport {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${(error as Error).message}`);
  }
  const { data: report, error } = CoverageReportSchema.safeParse(content);
  if (!report) {
    const [issue] = error.issues;
    throw new Error([`${file} is not a coverage file`, issue.path.join('.'), issue.message].filter(Boolean).join(': '));
  }

  for (const view of viewsOf(report)) {
    if (view.file) view.file = path.resolve(path.dirname(file), view.file);
  }
  return report;
}

export function writeCoverageFile(report: CoverageReport, dir: string): string {
  mkdirSync(dir, { recursive: true });
  for (const view of viewsOf(report)) {
    if (!view.file) continue;
    const name = ['screenshots', view.session, path.basename(view.file)].join('/');
    const target = path.join(dir, name);
    mkdirSync(path.dirname(target), { recursive: true });
    if (view.file !== target) copyFileSync(view.file, target);
    view.file = name;
  }

  const file = path.join(dir, 'coverage.json');
  writeFileSync(file, JSON.stringify(report, null, 2));
  return file;
}
