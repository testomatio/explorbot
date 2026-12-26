import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SkillsCommand } from '../../src/commands/skills-command.ts';

const SKILLS = ['explorbot-fundamentals', 'explorbot-plan', 'explorbot-setup', 'prima'];

describe('SkillsCommand', () => {
  test('bundles every skill as a folder with a SKILL.md named after it', () => {
    const bundled = SkillsCommand.bundled().map((skill) => skill.name);

    expect(bundled).toEqual(SKILLS);
    for (const skill of SkillsCommand.bundled()) {
      expect(readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf-8')).toContain(`\nname: ${skill.name}\n`);
      expect(skill.description.length).toBeGreaterThan(20);
    }
    const fundamentals = SkillsCommand.bundled().find((skill) => skill.name === 'explorbot-fundamentals')!;
    expect(existsSync(path.join(fundamentals.dir, 'references', 'no-install.md'))).toBe(true);
  });

  test('lists the bundled skills with the install command of the calling CLI', () => {
    const list = SkillsCommand.list('npx prima-cli');

    for (const name of SKILLS) expect(list).toContain(name);
    expect(list).toContain('npx prima-cli skills install --global');
    expect(SkillsCommand.list()).toContain('skills install --global');
  });

  test('installs every skill for every agent under the scope root, references included', () => {
    const root = roots();

    const files = SkillsCommand.install({ roots: root });

    expect(files).toHaveLength(SKILLS.length * 2);
    for (const name of SKILLS) {
      for (const dir of ['.claude/skills', '.agents/skills']) {
        const file = path.join(root.local, dir, name, 'SKILL.md');
        expect(files).toContain(file);
        expect(readFileSync(file, 'utf-8')).toBe(SkillsCommand.render(name));
      }
    }
    expect(existsSync(path.join(root.local, '.claude/skills/explorbot-fundamentals/references/no-install.md'))).toBe(true);
  });

  test('installs into the home directory with the global scope', () => {
    const root = roots();

    const files = SkillsCommand.install({ scope: 'global', roots: root, names: ['prima'] });

    expect(files).toEqual([path.join(root.global, '.claude/skills/prima/SKILL.md'), path.join(root.global, '.agents/skills/prima/SKILL.md')]);
    expect(existsSync(path.join(root.local, '.claude/skills'))).toBe(false);
  });

  test('installs the defaults of a CLI and a single skill by name', () => {
    const root = roots();

    expect(SkillsCommand.install({ roots: root, defaults: ['prima'] })).toHaveLength(2);
    expect(SkillsCommand.install({ roots: root, names: ['explorbot-plan'] })).toHaveLength(2);
    expect(existsSync(path.join(root.local, '.claude/skills/explorbot-setup'))).toBe(false);
  });

  test('overwrites its own files on re-install and leaves other files alone', () => {
    const root = roots();
    const file = path.join(root.local, '.claude/skills/prima/SKILL.md');
    const notes = path.join(root.local, '.claude/skills/prima/notes.md');
    SkillsCommand.install({ roots: root, names: ['prima'] });
    writeFileSync(file, 'edited');
    writeFileSync(notes, 'keep me');

    SkillsCommand.install({ roots: root, names: ['prima'] });

    expect(readFileSync(file, 'utf-8')).toBe(SkillsCommand.render('prima'));
    expect(readFileSync(notes, 'utf-8')).toBe('keep me');
  });

  test('refuses an unknown skill', () => {
    expect(() => SkillsCommand.install({ roots: roots(), names: ['netscape'] })).toThrow(/Unknown skill "netscape". Available: explorbot-fundamentals/);
  });

  test('renders the provider key help into the prima skill and leaves the marker out', () => {
    const skill = SkillsCommand.render('prima');

    expect(skill).toContain('OPENROUTER_API_KEY');
    expect(skill).not.toContain('<!-- provider-keys -->');
    expect(SkillsCommand.render('explorbot-plan')).not.toContain('API_KEY');
  });
});

let counter = 0;

function roots(): Record<string, string> {
  const base = mkdtempSync(path.join(tmpdir(), `explorbot-skills-${counter++}-`));
  return { local: path.join(base, 'project'), global: path.join(base, 'home') };
}
