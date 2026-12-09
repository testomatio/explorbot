import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Chief } from '../../boat/api-tester/src/ai/chief.ts';
import { maxTestsOption, stylesOption } from '../../boat/api-tester/src/config.ts';

const ENV_KEYS = ['EXPLORBOT_MAX_TESTS', 'EXPLORBOT_STYLES'];

describe('apibot run options', () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('takes the test limit and the styles from the environment', () => {
    process.env.EXPLORBOT_MAX_TESTS = '4';
    process.env.EXPLORBOT_STYLES = 'normal, Psycho ,';

    expect(maxTestsOption()).toBe(4);
    expect(stylesOption()).toEqual(['normal', 'psycho']);
  });

  it('lets a flag win over the environment, and leaves both unset when neither is given', () => {
    process.env.EXPLORBOT_MAX_TESTS = '4';
    process.env.EXPLORBOT_STYLES = 'normal';

    expect(maxTestsOption('2')).toBe(2);
    expect(stylesOption('hacker')).toEqual(['hacker']);
    delete process.env.EXPLORBOT_MAX_TESTS;
    delete process.env.EXPLORBOT_STYLES;
    expect(maxTestsOption()).toBeUndefined();
    expect(stylesOption(' , ')).toBeUndefined();
  });

  it('refuses a test limit that is not a positive number', () => {
    expect(() => maxTestsOption('many')).toThrow('--max-tests needs a positive number, got "many"');
    expect(() => maxTestsOption('0')).toThrow('--max-tests needs a positive number');
  });
});

describe('Chief test limit', () => {
  const chief = () => new Chief({ getAgenticModel: () => ({}) } as any, { api: { baseEndpoint: 'https://api.example.test' } } as any);

  it('asks for at most as many scenarios as the limit says', () => {
    const prompt = (chief() as any)
      .buildConversation('/tests', 'normal', '', 2)
      .messages.map((message: any) => message.content)
      .join('\n');

    expect(prompt).toContain('Create 2-2 API testing scenarios');
  });

  it('keeps the default range without a limit', () => {
    const prompt = (chief() as any)
      .buildConversation('/tests', 'normal')
      .messages.map((message: any) => message.content)
      .join('\n');

    expect(prompt).toContain('Create 3-10 API testing scenarios');
  });
});
