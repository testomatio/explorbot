import { beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { VideoRenderer } from '../src/video/video-renderer.ts';

let dir = '';

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'prima-renderer-')));
});

function install(root: string, code = '') {
  const engine = path.join(root, 'node_modules/@hyperframes/engine');
  mkdirSync(engine, { recursive: true });
  writeFileSync(path.join(engine, 'package.json'), '{"name":"@hyperframes/engine","type":"module","main":"index.js"}');
  writeFileSync(path.join(engine, 'index.js'), code);
  return path.join(engine, 'index.js');
}

describe('VideoRenderer', () => {
  test('finds the engine next to Prima first, then where "install video-editor" puts it', () => {
    const [prima, home] = [path.join(dir, 'prima'), path.join(dir, 'home')];
    const installed = install(home);

    expect(new VideoRenderer(path.join(prima, 'index.js'), home).locate()).toBe(installed);
    const beside = install(path.join(dir, 'bundled'));
    expect(new VideoRenderer(path.join(dir, 'bundled', 'index.js'), home).locate()).toBe(beside);
  });

  test('without the engine says how to install it and that the plain video still works', () => {
    const renderer = new VideoRenderer(path.join(dir, 'index.js'), path.join(dir, 'home'));

    expect(() => renderer.locate()).toThrow('prima-cli install video-editor');
    expect(() => renderer.locate()).toThrow('without --style works');
  });

  test('a failed drawing reports what the engine said and leaves neither a video nor its stage behind', async () => {
    const stages: string[] = [];
    (globalThis as any).primaStages = stages;
    install(dir, "export const createFileServer = async ({ projectDir }) => { globalThis.primaStages.push(projectDir); throw new Error('no port left'); };");
    const renderer = new VideoRenderer(path.join(dir, 'index.js'), dir);
    const output = path.join(dir, 'out.webm');
    const project: any = { dir: path.join(dir, 'project'), preset: { settings: {} } };
    mkdirSync(project.dir);

    await expect(renderer.render(project, { clips: [], seconds: 1 } as any, output, {} as any)).rejects.toThrow('could not be drawn: no port left');
    expect(stages).toHaveLength(1);
    expect(existsSync(stages[0])).toBe(false);
    expect(existsSync(output)).toBe(false);
  });
});
