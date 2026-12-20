import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DiskFiles, type Document, type FileText, Problem, ScriptedYaml } from 'scripted-yaml';
import { parse as parseYaml } from 'yaml';
import { ConfigParser, outputPath } from './config.js';
import { type PropDefinition, checkLines, isReadOnlyCheck } from './props-checker.ts';

export const PROPS_DSL = 'props.dsl.yml';
export const RECORDED_HEADER = '// recorded from ';
const BUNDLED_DSL = resolve(dirname(fileURLToPath(import.meta.url)), '../props', PROPS_DSL);

export class PropsTracker {
  static disabled = false;
  private dir: string;
  private scripted = new ScriptedYaml({ files: new PropsFiles(), markers: { js: (source: string) => ({ js: source }) } });

  constructor(dir?: string) {
    if (dir) {
      this.dir = dir;
      return;
    }
    const configParser = ConfigParser.getInstance();
    this.dir = configParser.resolveProjectDir(configParser.getConfig().dirs?.props || 'props');
  }

  get directory(): string {
    return this.dir;
  }

  init(): { path: string; updated: boolean } {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, PROPS_DSL);
    const bundled = readFileSync(BUNDLED_DSL, 'utf8');
    if (existsSync(path) && readFileSync(path, 'utf8') === bundled) return { path, updated: false };
    writeFileSync(path, bundled);
    return { path, updated: true };
  }

  get files(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter(isSpecFile)
      .sort()
      .map((name) => join(this.dir, name));
  }

  get scripts(): string[] {
    return [this.dir, outputPath('props')].flatMap((dir) => {
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((name) => name.endsWith('.js'))
        .sort()
        .map((name) => join(dir, name));
    });
  }

  recordedKeys(): Set<string> {
    const keys = new Set<string>();
    for (const script of this.scripts) {
      for (const line of readFileSync(script, 'utf8').split('\n')) {
        if (!line.startsWith(RECORDED_HEADER)) continue;
        const source = line.split(' · ').find((part) => part.startsWith('source '));
        if (source) keys.add(source.slice('source '.length));
      }
    }
    return keys;
  }

  validate(): Problem[] {
    return this.files.flatMap((file) => {
      const problems = this.scripted.validate(file);
      if (problems.some((problem) => problem.severity === 'error')) return problems;
      return [...problems, ...structureProblems(file)];
    });
  }

  readRecords(file: string): Record<string, PropRecord> {
    const path = recordPath(file);
    if (!existsSync(path)) return {};
    return JSON.parse(readFileSync(path, 'utf8'));
  }

  writeRecords(file: string, records: Record<string, PropRecord>): void {
    const path = recordPath(file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(records, null, 2));
  }

  async load(): Promise<Document[]> {
    if (PropsTracker.disabled) return [];
    const broken = new Set(
      this.validate()
        .filter((problem) => problem.severity === 'error')
        .map((problem) => problem.file)
    );
    return Promise.all(this.files.filter((file) => !broken.has(file)).map((file) => this.scripted.load(file)));
  }
}

class PropsFiles extends DiskFiles {
  read(path: string, from: string | undefined): FileText | undefined {
    if (basename(path) !== PROPS_DSL) return super.read(path, from);
    return { file: BUNDLED_DSL, text: readFileSync(BUNDLED_DSL, 'utf8') };
  }
}

function recordPath(file: string): string {
  return outputPath('props', `${basename(file, extname(file))}.json`);
}

function isSpecFile(name: string): boolean {
  if (name.endsWith('.dsl.yml')) return false;
  return name.endsWith('.yml') || name.endsWith('.yaml');
}

function structureProblems(file: string): Problem[] {
  const data = parseYaml(readFileSync(file, 'utf8')) as Record<string, any>;
  if (!data?.$dsl) return [new Problem(file, 0, 0, '$dsl', `a props file starts with "$dsl: ./${PROPS_DSL}"`)];
  const states = new Set(Object.keys(data.states ?? {}));
  const problems: Problem[] = [];
  (data.properties ?? []).forEach((property: Record<string, unknown>, index: number) => {
    for (const key of ['from', 'to']) {
      for (const place of [property[key]].flat()) {
        if (typeof place !== 'string') continue;
        if (states.has(place)) continue;
        if (key === 'to' && place === 'previous') continue;
        problems.push(new Problem(file, 0, 0, `properties[${index + 1}].${key}`, `"${place}" is not a state declared under states`));
      }
    }
    const at = `properties[${index + 1}]`;
    if (property['then!'] !== undefined || property['then!js'] !== undefined) {
      problems.push(new Problem(file, 0, 0, at, '"then" is a sentence for the decision model: put formulas in "check!" and CodeceptJS assertions in "check!js"'));
    }
    if ([property.to, property['to!'], property.then, property['check!'], property['check!js']].every((value) => value === undefined)) {
      problems.push(new Problem(file, 0, 0, at, 'a property checks something: give it "to", "then", "check!" or "check!js"'));
    }
    for (const line of checkLines(property['check!js'])) {
      if (isReadOnlyCheck(line)) continue;
      problems.push(new Problem(file, 0, 0, `${at}.check!js`, `"${line}" is not a read-only CodeceptJS assertion: use I.see*, I.dontSee*, I.grab* or I.wait*`));
    }
  });
  return problems;
}

export interface PropRecord {
  title: string;
  scope?: string;
  property?: PropDefinition;
  passes: string[];
  yes: string[];
  no: string[];
  assertion?: string;
}
