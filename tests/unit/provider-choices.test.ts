import { afterEach, describe, expect, it } from 'bun:test';
import { ConfigParser, modelName, providerChoices, recommendedAIConfig } from '../../src/config.ts';

const savedKey = process.env.GROQ_API_KEY;

afterEach(() => {
  if (savedKey) process.env.GROQ_API_KEY = savedKey;
  if (!savedKey) process.env.GROQ_API_KEY = '';
});

describe('providerChoices', () => {
  it('lists every provider from models.json with its key status', () => {
    process.env.GROQ_API_KEY = '';
    const choices = providerChoices();
    expect(choices.map((choice) => choice.provider)).toEqual(Object.keys(ConfigParser.recommendedModels()));
    expect(choices.find((choice) => choice.provider === 'groq')?.hasKey).toBe(false);

    process.env.GROQ_API_KEY = 'test-key';
    expect(providerChoices().find((choice) => choice.provider === 'groq')?.hasKey).toBe(true);
  });
});

describe('recommendedAIConfig', () => {
  it('fills every role from the provider recommendation', async () => {
    const recommended = ConfigParser.recommendedModels().groq;
    const ai = await recommendedAIConfig('groq');
    expect(modelName(ai.model)).toBe(recommended.model);
    expect(modelName(ai.agenticModel)).toBe(recommended.agenticModel);
    expect(modelName(ai.visionModel)).toBe(recommended.visionModel);
  });

  it('uses one explicit model for text roles and keeps the provider vision model', async () => {
    const ai = await recommendedAIConfig('groq/some-model');
    expect(modelName(ai.model)).toBe('some-model');
    expect(modelName(ai.agenticModel)).toBe('some-model');
    expect(modelName(ai.visionModel)).toBe(ConfigParser.recommendedModels().groq.visionModel);
  });
});
