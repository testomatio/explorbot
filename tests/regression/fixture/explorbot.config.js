import { appendFileSync } from 'node:fs';

const USAGE_FILE = process.env.USAGE_FILE;
const CLOUDFLARE_NEURON_USD = 0.011 / 1000;

const config = {
  web: {
    url: process.env.APP_URL,
  },

  playwright: {
    browser: 'chromium',
    windowSize: '1600x1200',
  },

  reporter: {
    enabled: true,
    markdown: true,
  },

  dirs: {
    knowledge: 'knowledge',
    experience: 'experience',
    output: 'output',
  },

  ai: {
    recommendedModels: process.env.BENCH_PROVIDER || 'openrouter',
    model: process.env.BENCH_MODEL,
    visionModel: process.env.BENCH_VISION_MODEL,
    agenticModel: process.env.BENCH_AGENTIC_MODEL,

    config: {
      maxOutputTokens: 8000,
    },

    agents: {
      researcher: {
        reasoning: 'low',
      },
      planner: {
        reasoning: 'none',
      },
      pilot: {
        reasoning: 'none',
      },
      quartermaster: {
        enabled: false,
      },
      fisherman: {
        enabled: false,
      },
      analyst: {
        enabled: true,
      },
      historian: {
        enabled: false,
      },
    },
  },
};

if (USAGE_FILE) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => recordUsage(originalFetch, input, init);
}

export default config;

async function recordUsage(originalFetch, input, init) {
  const started = Date.now();
  const url = String(input?.url || input);
  const cloudflare = url.includes('api.cloudflare.com');
  if (init?.body && url.includes('openrouter.ai')) {
    const parsed = JSON.parse(String(init.body));
    parsed.usage = { include: true };
    init = { ...init, body: JSON.stringify(parsed) };
  }
  const response = await originalFetch(input, init);
  response
    .clone()
    .json()
    .then((raw) => {
      const body = raw?.result || raw;
      const usage = body?.usage;
      if (!usage) return;
      let cost = usage.cost;
      if (cloudflare) cost = (usage.neurons || 0) * CLOUDFLARE_NEURON_USD;
      const row = {
        model: body.model,
        provider: body.provider || (cloudflare && 'cloudflare'),
        image: String(init?.body || '').includes('image_url'),
        cost,
        prompt: usage.prompt_tokens || 0,
        completion: usage.completion_tokens || 0,
        cached: usage.prompt_tokens_details?.cached_tokens || 0,
        reasoning: usage.completion_tokens_details?.reasoning_tokens || 0,
        ms: Date.now() - started,
      };
      appendFileSync(USAGE_FILE, `${JSON.stringify(row)}\n`);
    })
    .catch(() => {});
  return response;
}
