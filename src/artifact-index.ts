import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ConfigParser, outputPath } from './config.ts';
import type { ExplorBot } from './explorbot.ts';
import { Plan } from './test-plan.ts';
import { mdq } from './utils/markdown-query.ts';
import { listTestFiles } from './utils/test-files.ts';

const MAX_ENTRIES = 200;

export class ArtifactIndex {
  constructor(private explorBot: ExplorBot) {}

  list(kind: ArtifactKind): ArtifactEntry[] {
    return this[kind]();
  }

  plans(): ArtifactEntry[] {
    return Plan.listFiles(this.explorBot.getPlansDir()).map((file) => ({
      kind: 'plans' as const,
      name: file.name,
      path: file.path,
      title: file.title || file.name,
      detail: `${file.testCount} tests · ${file.url || '/'}`,
      modifiedAt: file.modifiedAt,
    }));
  }

  tests(): ArtifactEntry[] {
    return newestFirst(
      listTestFiles(ConfigParser.getInstance().getTestsDir()).map((filePath) => ({
        kind: 'tests' as const,
        name: path.basename(filePath),
        path: filePath,
        title: path.basename(filePath, '.js'),
        detail: 'CodeceptJS test',
        modifiedAt: modifiedAt(filePath),
      }))
    );
  }

  reports(): ArtifactEntry[] {
    return listMarkdown(outputPath('reports'), 'reports');
  }

  research(): ArtifactEntry[] {
    return listMarkdown(outputPath('research'), 'research');
  }

  knowledge(): ArtifactEntry[] {
    return this.explorBot
      .knowledgeTracker()
      .listAllKnowledge()
      .map((knowledge) => ({
        kind: 'knowledge' as const,
        name: path.basename(knowledge.filePath),
        path: knowledge.filePath,
        title: knowledge.url || path.basename(knowledge.filePath),
        detail: knowledge.firstLine,
        modifiedAt: modifiedAt(knowledge.filePath),
      }));
  }

  experience(): ArtifactEntry[] {
    return newestFirst(
      this.explorBot
        .experienceTracker()
        .getAllExperience()
        .map((record) => ({
          kind: 'experience' as const,
          name: path.basename(record.filePath),
          path: record.filePath,
          title: String((record.data as Record<string, unknown>)?.url || path.basename(record.filePath)),
          detail: String((record.data as Record<string, unknown>)?.title || ''),
          modifiedAt: modifiedAt(record.filePath),
        }))
    );
  }

  read(entry: Pick<ArtifactEntry, 'path'>): string {
    if (!existsSync(entry.path)) return `${entry.path} no longer exists`;
    return readFileSync(entry.path, 'utf8');
  }
}

export const ARTIFACT_KINDS: ArtifactKind[] = ['plans', 'tests', 'reports', 'research', 'knowledge', 'experience'];

function listMarkdown(dir: string, kind: ArtifactKind): ArtifactEntry[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const filePath = path.join(dir, name);
      return { name, filePath, modifiedAt: modifiedAt(filePath) };
    })
    .sort((left, right) => right.modifiedAt - left.modifiedAt)
    .slice(0, MAX_ENTRIES);

  return entries.map(({ name, filePath, modifiedAt }) => {
    const content = readFileSync(filePath, 'utf8');
    const markdown = mdq(content);
    const title = markdown.heading().first().plainText().trim() || name;
    const url = String(markdown.frontmatter().url || '');
    return { kind, name, path: filePath, title, detail: url, modifiedAt };
  });
}

function modifiedAt(filePath: string): number {
  return statSync(filePath, { throwIfNoEntry: false })?.mtimeMs || 0;
}

function newestFirst(entries: ArtifactEntry[]): ArtifactEntry[] {
  return entries.sort((left, right) => right.modifiedAt - left.modifiedAt).slice(0, MAX_ENTRIES);
}

export type ArtifactKind = 'plans' | 'tests' | 'reports' | 'research' | 'knowledge' | 'experience';

export interface ArtifactEntry {
  kind: ArtifactKind;
  name: string;
  path: string;
  title: string;
  detail: string;
  modifiedAt: number;
}
