import type { ActionResult } from '../action-result.ts';
import { clearActivity, setActivity } from '../activity.ts';
import type { AIConfig } from '../config.ts';
import { Observability } from '../observability.ts';
import { createDebug, tag } from '../utils/logger.ts';
import { JudgeProvider } from './judge-provider.ts';

const debugLog = createDebug('explorbot:judge');

const APPROVAL_THRESHOLD = 0.7;

export const UNDECIDED = 'undecided';
const UNDECIDED_HINT = `Choose "${UNDECIDED}" if you are not sure or no option fits.`;
export const JUDGE_PAGE_CAP = 12000;

export class Decision {
  constructor(
    readonly value: string | null,
    readonly confidence: number,
    readonly answered = true
  ) {}

  get approved(): boolean {
    return this.value !== null;
  }

  get rejected(): boolean {
    return this.value === null;
  }
}

export class Judge {
  private failureReported = false;

  constructor(
    private provider: JudgeProvider,
    private enabled: { tool: boolean; direct: boolean },
    private threshold = APPROVAL_THRESHOLD
  ) {}

  static fromConfig(config: AIConfig['decisionModel']): Judge | null {
    if (!config) return null;
    const threshold = config.threshold ?? APPROVAL_THRESHOLD;
    if (!(threshold > 0 && threshold < 1)) throw new Error(`decisionModel.threshold must be between 0 and 1, got ${config.threshold}`);
    return new Judge(new JudgeProvider(config.provider, config.model), { tool: config.tool !== false, direct: config.direct !== false }, threshold);
  }

  get toolEnabled(): boolean {
    return this.enabled.tool;
  }

  async decide(question: string, options: string[] | boolean | null, state: unknown): Promise<Decision> {
    if (!this.enabled.direct) return new Decision(null, 0, false);
    return this.consult(question, options, state);
  }

  async assert(statement: string, state: unknown): Promise<boolean | null> {
    const decision = await this.decide(statement, null, state);
    if (decision.approved) return true;
    if (decision.answered && decision.confidence < 1 - this.threshold) return false;
    return null;
  }

  async assertAll(statements: Record<string, string>, state: unknown): Promise<Record<string, boolean | null>> {
    const undecided = Object.fromEntries(Object.keys(statements).map((key) => [key, null]));
    if (!this.enabled.direct || !Object.keys(statements).length) return undecided;
    return Observability.run('judge.decide', { tags: ['judge'] }, async () => {
      setActivity('⚖️ Asking judge...', 'ai');
      const probabilities = await this.provider
        .decideAll(state, statements)
        .catch((error: unknown) => this.recordFailure(error))
        .finally(() => clearActivity());
      if (!probabilities) return undecided;
      const verdicts: Record<string, boolean | null> = { ...undecided };
      for (const [key, probability] of Object.entries(probabilities)) {
        if (probability > this.threshold) verdicts[key] = true;
        if (probability < 1 - this.threshold) verdicts[key] = false;
      }
      return verdicts;
    });
  }

  async pick(question: string, options: string[], state: unknown): Promise<number | null> {
    if (new Set(options).size < options.length) return null;
    const decision = await this.decide(question, [...options, UNDECIDED], state);
    if (!decision.value) return null;
    return options.indexOf(decision.value) + 1;
  }

  async consult(question: string, options: string[] | boolean | null, state: unknown): Promise<Decision> {
    if (Array.isArray(options) && options.length < 2) return new Decision(null, 0);
    return Observability.run('judge.decide', { tags: ['judge'] }, async () => {
      setActivity('⚖️ Asking judge...', 'ai');
      const decision = await this.request(question, options, state).finally(() => clearActivity());
      const span = Observability.getSpan();
      span?.setAttribute('ai.telemetry.metadata.judgeQuestion', question);
      span?.setAttribute('ai.telemetry.metadata.judgeDecision', JSON.stringify({ question, value: decision.value, confidence: decision.confidence, threshold: this.threshold, model: this.provider.model }));
      return decision;
    });
  }

  private async request(question: string, options: string[] | boolean | null, state: unknown): Promise<Decision> {
    let list: string[] | undefined;
    if (Array.isArray(options)) list = options;
    let instructions = question;
    if (list?.includes(UNDECIDED)) instructions = `${question} ${UNDECIDED_HINT}`;

    const answer = await this.provider.decide(state, instructions, list).catch((error: unknown) => this.recordFailure(error));
    if (!answer) return new Decision(null, 0, false);
    Observability.getSpan()?.setAttribute('langfuse.observation.output', JSON.stringify(answer));
    if (answer.probability <= this.threshold) return new Decision(null, answer.probability);
    if (answer.value === UNDECIDED) return new Decision(null, answer.probability);
    return new Decision(answer.value, answer.probability);
  }

  private recordFailure(error: unknown): null {
    debugLog('judge declined: %s', error);
    if (!this.failureReported) tag('warning').log(`Decision model ${this.provider.model} failed (${error}); continuing without it`);
    this.failureReported = true;
    const span = Observability.getSpan();
    span?.setAttribute('ai.telemetry.metadata.judgeError', String(error));
    span?.setAttribute('langfuse.observation.level', 'ERROR');
    span?.setAttribute('langfuse.observation.status_message', String(error));
    return null;
  }
}

export function pageEvidence(actionResult: ActionResult) {
  return { url: actionResult.url, title: actionResult.title, page: actionResult.getCompactARIA().slice(0, JUDGE_PAGE_CAP) };
}
