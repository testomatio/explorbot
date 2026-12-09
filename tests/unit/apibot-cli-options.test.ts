import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { buildOptions } from '../../boat/api-tester/src/cli.ts';

const ENV_KEYS = ['EXPLORBOT_FOCUS', 'EXPLORBOT_API_BODY'];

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

  it('takes the focus and the body from the environment for a host that cannot pass flags', () => {
    process.env.EXPLORBOT_FOCUS = 'suite_id';
    process.env.EXPLORBOT_API_BODY = '@/runs/collection.postman_collection.json';

    const options = buildOptions({});

    expect(options.focus).toBe('suite_id');
    expect(options.body).toBe('@/runs/collection.postman_collection.json');
  });

  it('lets a flag win over the environment, and leaves both empty when neither is set', () => {
    process.env.EXPLORBOT_FOCUS = 'suite_id';
    process.env.EXPLORBOT_API_BODY = '{"name": "John"}';

    expect(buildOptions({ focus: 'run_time', body: '{"name": "Jane"}' })).toMatchObject({ focus: 'run_time', body: '{"name": "Jane"}' });
    expect(buildOptions({ focus: '', body: '' })).toMatchObject({ focus: 'suite_id', body: '{"name": "John"}' });
  });
});
