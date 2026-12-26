# AI Provider Configuration

Explorbot connects to AI providers through the [Vercel AI SDK](https://sdk.vercel.ai/). Use any supported provider, and mix providers across different models.

Every provider below is set up the classical way: install its package, import it, build the client. Explorbot bundles some of these packages — for those you can skip the install and name the model as `'provider/model-id'` instead. See [Getting Started](./getting-started.md#2-configure) for that list and the two styles side by side.

A third, shortest style names just the provider: `ai: { recommendedModels: 'openrouter' }` fills every unset role from that provider's bundled recommendations. An explicit role set alongside it wins, so `recommendedModels` with a pinned `agenticModel` mixes both styles.

> The `export default` config block inside each `<!-- START/END provider -->` marker is generated from [`models.json`](../../models.json). After editing that file, run `bunosh docs:sync`. Everything else — including the import blocks — is hand-written.

## Requirements

Your model must support:
- Structured output (JSON mode)
- Tool use (function calling)

To analyze screenshots, you also need a vision-capable model.

Explorbot uses three roles: 

- `model` for token-heavy page reading of ARIA & HTMLs (cheap & fast).
- `visionModel` for screenshot analysis
- `agenticModel` as advisor and planner. 

Pick a fast, cheap model for the first two and a stronger one for the third. When a provider has no recommended model for one of these roles, combine it with another provider for that role.

An optional [decision model](#decision-model) can answer narrow yes/no and pick-one questions so the other models are called less often.

### OpenRouter

Start with OpenRouter. One key reaches [many providers and models](https://openrouter.ai/models).
Openrouter is an optimal solution as you can balance the models and provider for best price and speed.
So if your goal is to optimize costs, choose Openrouter.

> Openrouter is recommended to start as it serves best models 

Install the provider package:

```bash
npm i @openrouter/ai-sdk-provider
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createOpenRouter } from '@openrouter/ai-sdk-provider';

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
});
```

Set the recommended models in the exported config:

<!-- START provider:openrouter -->
```javascript
export default {
  ai: {
    model: openrouter('meta/muse-ember-1.1'),
    visionModel: openrouter('meta/muse-ember-1.1'),
    agenticModel: openrouter('deepseek/deepseek-v4.1-flash-1214'),
    decisionModel: { provider: 'openrouter', model: '~typesafe/jev-latest' },
    toolChoice: 'auto',
  },
};
```
<!-- END provider:openrouter -->

Pick model IDs from [OpenRouter](https://openrouter.ai/) that support structured output and tools. The `:nitro` variants route to the fastest available host.

### Groq

Install the provider package:

```bash
npm i @ai-sdk/groq
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createGroq } from '@ai-sdk/groq';

const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY,
});
```

Set the recommended models in the exported config:

<!-- START provider:groq -->
```javascript
export default {
  ai: {
    model: groq('openai/gpt-oss-20b'),
    visionModel: groq('qwen/qwen3.6-27b'),
    agenticModel: groq('qwen/qwen3.6-27b'),
  },
};
```
<!-- END provider:groq -->

The gpt-oss models are fast and cheap; the larger 120B handles the agenticModel role.

### OpenAI

Install the provider package:

```bash
npm i @ai-sdk/openai
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createOpenAI } from '@ai-sdk/openai';

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});
```

Set the recommended models in the exported config:

<!-- START provider:openai -->
```javascript
export default {
  ai: {
    model: openai('gpt-6-luna'),
    visionModel: openai('gpt-6-luna'),
    agenticModel: openai('gpt-6-luna'),
    decisionModel: { provider: 'openai', model: 'gpt-6-luna' },
  },
};
```
<!-- END provider:openai -->

### Anthropic

Claude Haiku is the only Anthropic model suited to Explorbot, and even it is too costly per token for the token-heavy roles, so we recommend it only for the low-volume agenticModel. Use a cheaper provider for `model` and `visionModel` (see [Multi-Provider Configuration](#multi-provider-configuration)).

Install the provider package:

```bash
npm i @ai-sdk/anthropic
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createAnthropic } from '@ai-sdk/anthropic';

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});
```

Set the recommended model in the exported config:

<!-- START provider:anthropic -->
```javascript
export default {
  ai: {
    model: anthropic('claude-haiku-5-5'),
    visionModel: anthropic('claude-haiku-5-5'),
    agenticModel: anthropic('claude-haiku-5-5'),
  },
};
```
<!-- END provider:anthropic -->

### Azure OpenAI

Install the provider package:

```bash
npm i @ai-sdk/azure
```

Import it inside `explorbot.config.ts` and create the client from your resource name and API key:

```javascript
import { createAzure } from '@ai-sdk/azure';

const azure = createAzure({
  resourceName: process.env.AZURE_RESOURCE_NAME,
  apiKey: process.env.AZURE_API_KEY,
});
```

Set the models in the exported config, using the deployment names you created in your resource:

```javascript
export default {
  ai: {
    model: azure('your-deployment-name'),
    visionModel: azure('your-deployment-name'),
    agenticModel: azure('your-deployment-name'),
  },
};
```

Azure addresses models by the deployment names you create in your resource, not by public model IDs. Use separate deployments if chat and vision run on different endpoints.

### Google (Gemini)

An API key from [Google AI Studio](https://aistudio.google.com/apikey) already has the Gemini API enabled. A key from the Google Cloud console may need the API enabled first, and service-account (Vertex Express) keys use a different API surface than the one this provider targets.

Install the provider package:

```bash
npm i @ai-sdk/google
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createGoogleGenerativeAI } from '@ai-sdk/google';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_API_KEY,
});
```

Set the recommended models in the exported config:

<!-- START provider:google -->
```javascript
export default {
  ai: {
    model: google('gemini-3.1-flash-lite'),
    visionModel: google('gemini-3.1-flash-lite'),
    agenticModel: google('gemini-3.5-flash'),
    decisionModel: { provider: 'google', model: 'gemini-decision-1' },
  },
};
```
<!-- END provider:google -->

The flash-lite tier is the cheapest current option for the token-heavy `model` and `visionModel` roles; the full flash is stronger for the low-volume `agenticModel`.

On a free (no-billing) key the `agenticModel` is heavily rate-limited and will fail with quota errors mid-session — keep every role on the flash-lite model or enable billing. Google also retires older models for new accounts: `gemini-2.5-flash` and `gemini-2.5-flash-lite` return a 404 for keys created after their cutoff, and enabling billing does not bring them back.

Note: Gemini models are slower than hosted OSS models on Groq or Cerebras. Everything works, sessions just take more wall-clock time.

### Mistral

Install the provider package:

```bash
npm i @ai-sdk/mistral
```

Import it inside `explorbot.config.ts` and create the client from your API key:

```javascript
import { createMistral } from '@ai-sdk/mistral';

const mistral = createMistral({
  apiKey: process.env.MISTRAL_API_KEY,
});
```

Set the recommended models in the exported config:

<!-- START provider:mistral -->
```javascript
export default {
  ai: {
    model: mistral('mistral-5-nano'),
    visionModel: mistral('mistral-5-flash'),
    agenticModel: mistral('mistral-5-flash'),
    reasoning: { model: 'low' },
  },
};
```
<!-- END provider:mistral -->

Mistral 5 Nano covers the token-heavy `model` role. Mistral 5 Flash handles the low-volume `visionModel` and `agenticModel` roles — it accepts image input, so it can read screenshots.

Both are reasoning models in public preview, and their reasoning cannot be turned off. By default they reason at high effort, which makes the high-volume `model` role slow, so `reasoning` lowers it for Nano. Flash keeps its default for planning. The `low` level needs `@ai-sdk/mistral` 4.0.106 or newer.

### Poolside

Poolside serves an OpenAI-compatible endpoint, so it uses the OpenAI provider package with a custom `baseURL`:

```bash
npm i @ai-sdk/openai
```

Import it inside `explorbot.config.ts` and point the client at the poolside endpoint:

```javascript
import { createOpenAI } from '@ai-sdk/openai';

const poolside = createOpenAI({
  apiKey: process.env.POOLSIDE_API_KEY,
  baseURL: 'https://inference.poolside.ai/v1',
});
```

Set the recommended models in the exported config:

<!-- START provider:poolside -->
```javascript
export default {
  ai: {
    model: poolside('poolside/laguna-xs-2.1'),
  },
};
```

> [!NOTE]
> This provider currently doesn't serve `visionModel` and `agenticModel`, which is required for Explorbot to run at optimal cost and speed.
> It is recommended to pair it with another AI provider.
<!-- END provider:poolside -->

Laguna XS is an agentic coding model — fast, cheap, and reliable at tool calling, which makes it a good fit for the token-heavy `model` role that reads page HTML and drives the browser.

Keep `agenticModel` on another provider. Poolside's endpoint accepts `response_format: json_schema` but does not enforce it, so structured-output calls depend on the model volunteering valid JSON. Laguna XS usually does; Laguna S answers in prose instead, which makes it unusable for the Planner, Pilot, and Captain. Laguna S is also slow enough under page-sized prompts to hit Explorbot's request timeouts, so it is not a substitute for Laguna XS in the `model` role either.

### Cloudflare

Cloudflare serves its Workers AI models through [AI Gateway](https://developers.cloudflare.com/ai-gateway/). Explorbot reaches it with `createAI` from Cloudflare's `agents` package, which is not bundled — install it next to Explorbot:

```bash
npm i agents
```

Set the credentials and Explorbot picks the provider up:

```bash
export CLOUDFLARE_API_TOKEN=your-token      # Account › Workers AI › Read
export CLOUDFLARE_ACCOUNT_ID=your-account-id
export CLOUDFLARE_GATEWAY_ID=my-gateway     # optional, defaults to "default"
```

Use the recommended models with `ai: { recommendedModels: 'cloudflare' }`, or name one as `'cloudflare/@cf/author/model'`. The models set by `recommendedModels`:

<!-- START provider:cloudflare -->
```javascript
export default {
  ai: {
    model: cloudflare('@cf/zai-org/glm-4.7-flash'),
    visionModel: cloudflare('@cf/deepseek-ai/deepseek-v4.1-flash-1017'),
    agenticModel: cloudflare('@cf/deepseek-ai/deepseek-v4.1-flash-1017'),
    decisionModel: { provider: 'cloudflare', model: 'clef-flash' },
  },
};
```
<!-- END provider:cloudflare -->

The decision model is Cloudflare's `clef-flash`, reached through the `@ai-sdk/typesafe-ai` provider (clef speaks Typesafe's System One API); `clef-omni` and `clef` are larger alternatives. Some Workers AI models need the Workers Paid plan or prepaid AI Gateway credits; the free plan includes 10,000 neurons a day. Cloudflare retires Workers AI models on short notice, so check the [model catalog](https://developers.cloudflare.com/workers-ai/models/) when a model starts returning a deprecation error.

## Decision Model

A decision model is an optional fourth role. It does not generate text or call tools. It receives the current state and one closed question, and returns an answer with a probability. Explorbot uses it for narrow choices that would otherwise take a call to a larger model or a guess.

Explorbot calls decision models through the Vercel AI SDK. It supports TypeSafe's Jev, reached through OpenRouter or through TypeSafe's API directly, OpenAI's Decisions API (`{ provider: 'openai', model: 'gpt-6-luna' }`), Google's Gemini Decisions API (`{ provider: 'google', model: 'gemini-decision-1' }`) and Cloudflare's clef models (`{ provider: 'cloudflare', model: 'clef-flash' }`). OpenRouter serves the OpenAI and Google models too, as `openai/gpt-6-luna-decisions` and `google/gemini-decision-1`.

```javascript
export default {
  ai: {
    // ...your model, visionModel, agenticModel...
    decisionModel: { provider: 'openrouter', model: 'typesafe/jev-1.13' },
    // or: decisionModel: { provider: 'typesafe', model: 'jev-latest' },
  },
};
```

| Option | Type | Description |
|--------|------|-------------|
| `provider` | `'openrouter' \| 'typesafe' \| 'openai' \| 'google' \| 'cloudflare'` | Authenticates with `OPENROUTER_API_KEY`, `TYPESAFE_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` or `CLOUDFLARE_API_TOKEN` (with `CLOUDFLARE_ACCOUNT_ID`) |
| `model` | `string` | Model ID at that provider |
| `tool` | `boolean` | Give Tester and Pilot a `judge` tool to ask their own questions. Default: `true` |
| `direct` | `boolean` | Consult the model at Explorbot's built-in decision points. Default: `true` |
| `threshold` | `number` | How sure the model must be before Explorbot acts on an answer, between 0 and 1. Default: `0.7` |

Without a config file, or to turn it on for one run, set `EXPLORBOT_DECISION_MODEL` or pass `--decision-model` as `provider/model-id`. It overrides `provider` and `model` in the config and keeps `tool` and `direct`:

```bash
EXPLORBOT_DECISION_MODEL=openrouter/typesafe/jev-1.13 npx explorbot explore
npx prima-cli go "Settings" --decision-model typesafe/jev-latest
```

Leave `decisionModel` unset and Explorbot never calls it. An unknown provider, a missing API key, or a `threshold` outside 0 and 1 stops Explorbot at startup.

Explorbot acts on an answer only when it is more sure than `threshold` (70% by default), and otherwise does what it would have done without the decision model. See [Decisions](../web-testing/decisions.md) for where it is consulted, the `judge` tool, and what happens when an answer is rejected.

## Multi-Provider Configuration

Mix clients the same way you assign `model`, `visionModel`, and `agenticModel`. Each field can use a different provider instance — a fast provider does the token-heavy reading while a stronger one makes the decisions:

```javascript
import { createGroq } from '@ai-sdk/groq';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';

const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY });

export default {
  ai: {
    model: groq('openai/gpt-oss-20b'),
    visionModel: groq('meta-llama/llama-4-scout-17b-16e-instruct'),
    agenticModel: openrouter('minimax/minimax-m2.5:nitro'),
  },
};
```

## Per-Agent Model Configuration

Any agent can override the defaults. Add an `agents` block and set per-agent options — a different `model` (using any client shown above) or a `reasoning` level:

```javascript
export default {
  ai: {
    // ...your model, visionModel, agenticModel...
    agents: {
      researcher: { reasoning: 'low' },
      planner: { reasoning: 'none' },
      tester: { reasoning: 'none' },
    },
  },
};
```

To set the effort for a whole model role instead, use `ai.reasoning`, for example `reasoning: { model: 'low' }`. A per-agent `reasoning` wins over it.

See [Configuration](../reference/configuration.md) for every per-agent option.

## Environment Variables

Set your API key as an environment variable, or use a `.env` file in your project root:

```bash
export OPENROUTER_API_KEY=your-key-here
export GROQ_API_KEY=your-key-here
export CEREBRAS_API_KEY=your-key-here
export OPENAI_API_KEY=your-key-here
export ANTHROPIC_API_KEY=your-key-here
export GOOGLE_API_KEY=your-key-here
export MISTRAL_API_KEY=your-key-here
export TYPESAFE_API_KEY=your-key-here
export CLOUDFLARE_API_TOKEN=your-token-here
export CLOUDFLARE_ACCOUNT_ID=your-account-id
```
