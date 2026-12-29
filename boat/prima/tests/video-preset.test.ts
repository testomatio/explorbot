import { beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VideoPreset } from '../src/video/video-preset.ts';

const builtIn = fileURLToPath(new URL('../video/presets', import.meta.url));
let own = '';

beforeEach(() => {
  own = mkdtempSync(path.join(tmpdir(), 'prima-presets-'));
});

function describePreset(name: string, settings: object, files: Record<string, string> = {}) {
  mkdirSync(path.join(own, name), { recursive: true });
  writeFileSync(path.join(own, name, 'preset.json'), JSON.stringify(settings));
  for (const [file, content] of Object.entries(files)) writeFileSync(path.join(own, name, file), content);
}

describe('VideoPreset', () => {
  test('every group of numbers in a built-in preset says why, and every scene has its file', () => {
    for (const name of readdirSync(builtIn)) {
      const settings = JSON.parse(readFileSync(path.join(builtIn, name, 'preset.json'), 'utf-8'));
      expect(settings.for).toBeString();
      const groups = Object.values(settings).filter((value) => typeof value === 'object') as any[];
      for (const group of groups.flat()) expect(group.why).toBeString();
      for (const { scene } of settings.scenes || []) expect(scene === 'recording' || existsSync(path.join(builtIn, name, 'scenes', `${scene}.js`))).toBe(true);
    }
  });

  test('an own preset says only what differs and takes the rest from the one it extends', () => {
    describePreset('release', { name: 'release', extends: 'presentation', camera: { zoom: 1.2 }, scenes: [{ scene: 'cover', seconds: 2 }] }, { 'style.css': 'own' });
    const preset = VideoPreset.load('release', [own, builtIn]);
    const base = VideoPreset.load('presentation').settings;
    const project = path.join(own, 'project');
    mkdirSync(project);
    preset.copyTo(project);

    expect(preset.settings.camera).toEqual({ ...base.camera, zoom: 1.2 });
    expect(preset.settings.encoding).toEqual(base.encoding);
    expect(preset.settings.scenes).toHaveLength(1);
    expect(readFileSync(path.join(project, 'style.css'), 'utf-8')).toBe('own');
    expect(existsSync(path.join(project, 'scenes', 'cover.js'))).toBe(true);
    expect(preset.styleGuide).toContain('# Presentation');
  });

  test('a folder named like a built-in preset replaces it and may extend it', () => {
    describePreset('presentation', { extends: 'presentation', camera: { zoom: 2 } });
    const { settings } = VideoPreset.load('presentation', [own, builtIn]);

    expect(settings.camera.zoom).toBe(2);
    expect(settings.camera.maxZoom).toBe(4);
  });

  test('a preset that cannot be used says what to do', () => {
    describePreset('broken', {});
    writeFileSync(path.join(own, 'broken', 'preset.json'), '{');

    expect(() => VideoPreset.load('missing', [own, builtIn])).toThrow('use broken, evidence, montage, presentation');
    expect(() => VideoPreset.load('broken', [own, builtIn])).toThrow('is not valid JSON');
    expect(() => VideoPreset.styled('evidence')).toThrow('draws no scenes');
  });
});
