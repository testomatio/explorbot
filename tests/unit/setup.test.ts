import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applySetup, setupStepFor } from '../../src/commands/init-command.ts';
import { KnowledgeTracker } from '../../src/knowledge-tracker.ts';
import { redactSecrets } from '../../src/utils/secrets.ts';
import { ConfigMissingError, ConfigParser } from '../../src/config.ts';
import { UrlMissingError, globalConfigPath, globalDir, globalEnvPath, siteUrlFromInput } from '../../src/global-config.ts';

describe('siteUrlFromInput', () => {
  it('adds http to local addresses and https to public hosts', () => {
    expect(siteUrlFromInput('localhost:3000')).toBe('http://localhost:3000');
    expect(siteUrlFromInput('127.0.0.1:8080/admin')).toBe('http://127.0.0.1:8080/admin');
    expect(siteUrlFromInput('app.example.com/login')).toBe('https://app.example.com/login');
  });

  it('keeps full URLs, paths and saved site names as typed', () => {
    expect(siteUrlFromInput(' http://app.test ')).toBe('http://app.test');
    expect(siteUrlFromInput('/dashboard')).toBe('/dashboard');
    expect(siteUrlFromInput('localhost_3050')).toBe('localhost_3050');
  });
});

describe('setupStepFor', () => {
  it('asks for a URL, a provider, or a provider with the failure shown', () => {
    expect(setupStepFor(new UrlMissingError('no url'))).toEqual({ stage: 'url' });
    expect(setupStepFor(new ConfigMissingError('no config'))).toEqual({ stage: 'provider' });
    expect(setupStepFor(new Error('AI connection failed: invalid key'))).toEqual({ stage: 'provider', error: 'Error: AI connection failed: invalid key' });
  });
});

describe('applySetup', () => {
  let home = '';
  let homedir: ReturnType<typeof spyOn>;

  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), 'explorbot-setup-'));
    homedir = spyOn(os, 'homedir').mockReturnValue(home);
    if (!globalDir().startsWith(home)) throw new Error('global dir is not isolated, refusing to write');
    ConfigParser.resetForTesting();
  });

  afterEach(() => {
    homedir.mockRestore();
    process.env.GROQ_API_KEY = '';
    rmSync(home, { recursive: true, force: true });
    ConfigParser.resetForTesting();
  });

  it('writes a global config and stores the key when nothing is configured', () => {
    applySetup({ provider: 'groq', apiKey: 'gsk-test' });
    expect(readFileSync(globalConfigPath(), 'utf8')).toContain("model: 'groq/");
    expect(readFileSync(globalEnvPath(), 'utf8')).toContain('GROQ_API_KEY=gsk-test');
    expect(process.env.GROQ_API_KEY).toBe('gsk-test');
  });

  it('stores placeholder values in the env file and keeps an unsaved login for this run', () => {
    KnowledgeTracker.resetSessionKnowledge();
    applySetup({ url: 'localhost:3000', auth: 'login ${env.SETUP_EMAIL}', vars: { SETUP_EMAIL: 'qa@example.test' } });
    expect(readFileSync(globalEnvPath(), 'utf8')).toContain('SETUP_EMAIL=qa@example.test');
    expect(process.env.SETUP_EMAIL).toBe('qa@example.test');
    expect(redactSecrets('user qa@example.test')).toBe('user ***REDACTED***');
    expect(KnowledgeTracker.hasSessionKnowledge()).toBe(true);
    KnowledgeTracker.resetSessionKnowledge();
    process.env.SETUP_EMAIL = '';
  });

  it('leaves a login that will be saved to knowledge out of the session', () => {
    KnowledgeTracker.resetSessionKnowledge();
    applySetup({ url: 'localhost:3000', auth: 'click Continue as guest', saveAuth: true });
    expect(KnowledgeTracker.hasSessionKnowledge()).toBe(false);
  });

  it('writes nothing for a URL answer', () => {
    applySetup({ url: 'localhost:3000' });
    expect(existsSync(globalConfigPath())).toBe(false);
  });
});
