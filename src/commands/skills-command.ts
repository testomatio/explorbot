import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { providerKeyHelp } from '../config.js';
import { getCliName } from '../utils/cli-name.js';
import { tag } from '../utils/logger.js';
import { mdq } from '../utils/markdown-query.js';
import { BaseCommand } from './base-command.js';

const DESCRIPTION = 'Install the skills that teach a coding agent to use this CLI';
const SKILL_FILE = 'SKILL.md';
const SKILL_DIRS = ['.claude/skills', '.agents/skills'];
const SKILLS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../skills');
const PROVIDER_KEYS = '<!-- provider-keys -->';

export class SkillsCommand extends BaseCommand {
  name = 'skills';
  description = DESCRIPTION;

  async execute(args: string): Promise<void> {
    tag('info').log(SkillsCommand.list());
  }

  static register(program: Command, options: RegisterOptions = {}): void {
    const skills = program.command('skills').description(DESCRIPTION);

    skills
      .command('install [names...]')
      .description('Install the skills into this project, or into the home directory with --global')
      .option('--global', 'Install into the home directory instead of this project')
      .action((names: string[], flags: { global?: boolean }) => {
        let scope: Scope = 'local';
        if (flags.global) scope = 'global';
        try {
          for (const file of SkillsCommand.install({ names, scope, defaults: options.defaults })) console.log(`installed ${file}`);
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          process.exit(1);
        }
      });

    skills
      .command('list')
      .description('Print the bundled skills')
      .action(() => console.log(SkillsCommand.list(options.cli)));
    skills.action(() => console.log(SkillsCommand.list(options.cli)));
  }

  static list(cli = getCliName()): string {
    const skills = SkillsCommand.bundled();
    if (!skills.length) return 'This package bundles no skills.';

    const width = skills.reduce((max, skill) => Math.max(max, skill.name.length), 0);
    const lines = [`Bundled skills (${skills.length}):`];
    for (const skill of skills) lines.push(`  ${skill.name.padEnd(width)}  ${skill.description}`);
    lines.push('', `Install them into this project with ${cli} skills install, into the home directory with ${cli} skills install --global.`);
    return lines.join('\n');
  }

  static render(name: string): string {
    const content = readFileSync(join(SKILLS_DIR, name, SKILL_FILE), 'utf8');
    if (!content.includes(PROVIDER_KEYS)) return content;

    const keys = providerKeyHelp()
      .map((line) => `- ${line}`)
      .join('\n');
    return content.replace(PROVIDER_KEYS, keys);
  }

  static install(options: InstallOptions): string[] {
    const skills = SkillsCommand.bundled();
    if (!skills.length) throw new Error('This package bundles no skills, there is nothing to install.');

    let names = skills.map((skill) => skill.name);
    if (options.defaults?.length) names = options.defaults;
    if (options.names?.length) names = options.names;

    const unknown = names.filter((name) => !skills.some((skill) => skill.name === name));
    if (unknown.length) throw new Error(`Unknown skill "${unknown[0]}". Available: ${skills.map((skill) => skill.name).join(', ')}`);

    const scope = options.scope || 'local';
    const root = options.roots?.[scope] || defaultRoots()[scope];

    const files: string[] = [];
    for (const name of names) {
      const dir = skills.find((skill) => skill.name === name)!.dir;
      for (const target of SKILL_DIRS.map((path) => join(root, path, name))) {
        cpSync(dir, target, { recursive: true });
        const file = join(target, SKILL_FILE);
        writeFileSync(file, SkillsCommand.render(name), 'utf8');
        files.push(file);
      }
    }
    return files;
  }

  static bundled(): Skill[] {
    if (!existsSync(SKILLS_DIR)) return [];

    const skills: Skill[] = [];
    for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = join(SKILLS_DIR, entry.name, SKILL_FILE);
      if (!existsSync(file)) continue;
      const description = String(mdq(readFileSync(file, 'utf8')).frontmatter().description ?? '');
      skills.push({ name: entry.name, description, dir: join(SKILLS_DIR, entry.name) });
    }
    return skills.sort((a, b) => a.name.localeCompare(b.name));
  }
}

function defaultRoots(): Record<Scope, string> {
  return { local: process.cwd(), global: homedir() };
}

type Scope = 'local' | 'global';

interface Skill {
  name: string;
  description: string;
  dir: string;
}

interface RegisterOptions {
  defaults?: string[];
  cli?: string;
}

interface InstallOptions {
  names?: string[];
  defaults?: string[];
  scope?: Scope;
  roots?: Record<Scope, string>;
}
