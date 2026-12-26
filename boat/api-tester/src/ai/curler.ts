import dedent from 'dedent';
import { z } from 'zod';
import type { AIProvider } from '../../../../src/ai/provider.ts';
import type { RequestStore } from '../../../../src/api/request-store.ts';
import type { KnowledgeTracker } from '../../../../src/knowledge-tracker.ts';
import { Observability } from '../../../../src/observability.ts';
import type { Reporter } from '../../../../src/reporter.ts';
import { type Test, TestResult } from '../../../../src/test-plan.ts';
import { createDebug, tag } from '../../../../src/utils/logger.ts';
import { RulesLoader } from '../../../../src/utils/rules-loader.ts';
import { loop } from '../../../../src/utils/loop.ts';
import type { ApiClient } from '../api-client.ts';
import { type SampleRequests } from '../sample-request.ts';
import { REPORT_MESSAGE_RULE, createCurlerTools } from './curler-tools.ts';

const debugLog = createDebug('explorbot:curler');

const MAX_ITERATIONS = 10;

export class Curler {
  private provider: AIProvider;
  private apiClient: ApiClient;
  private requestState: RequestStore;
  private reporter: Reporter;
  private knowledgeTracker?: KnowledgeTracker;

  constructor(provider: AIProvider, apiClient: ApiClient, requestState: RequestStore, reporter: Reporter, knowledgeTracker?: KnowledgeTracker) {
    this.provider = provider;
    this.apiClient = apiClient;
    this.requestState = requestState;
    this.reporter = reporter;
    this.knowledgeTracker = knowledgeTracker;
  }

  async test(test: Test, opts: CurlerTestOptions = {}): Promise<{ success: boolean }> {
    tag('info').log(`Testing: ${test.scenario}`);
    debugLog('Starting test:', test.scenario);

    this.requestState.clear();
    test.start();
    await this.reporter.reportTestStart();

    const conversation = this.provider.startConversation(this.buildSystemPrompt(opts.hasSpec, test.startUrl), 'curler', this.provider.getAgenticModel('curler'));
    const tools = createCurlerTools(this.apiClient, this.requestState, test, opts.searchSpec);

    const knowledge = test.startUrl && this.knowledgeTracker?.renderEndpointKnowledge(test.startUrl);
    if (knowledge) conversation.addUserText(knowledge);

    const initialPrompt = this.buildTestPrompt(test, opts);
    conversation.addUserText(initialPrompt);

    await Observability.run(
      `curler: ${test.scenario}`,
      {
        sessionId: test.sessionName,
        tags: ['curler'],
        input: {
          scenario: test.scenario,
          startUrl: test.startUrl,
          expected: test.expected,
        },
      },
      async () => {
        let previousStep = '';
        let repeats = 0;

        await loop(
          async ({ stop, iteration }) => {
            debugLog(`Iteration ${iteration}`);

            if (iteration > 1) {
              let warning = '';
              if (repeats) {
                warning = dedent`
                  The previous step only repeated the one before it. Do not send it again:
                  call finish when the scenario is verified, or do something different.
                `;
              }

              const requestLog = this.requestState.toLog();
              const nextStep = dedent`
                <request_log>
                ${requestLog || 'No requests made yet'}
                </request_log>

                <task>
                Continue testing. Review the request log above and proceed with the next step.
                ${warning}
                </task>

                <notes>
                ${test.notesToString() || 'No notes yet'}
                </notes>
              `;
              conversation.addUserText(nextStep);
            }

            const result = await this.provider.invokeConversation(conversation, tools, {
              maxToolRoundtrips: 5,
              toolChoice: 'required',
              agentName: 'curler',
            });

            if (!result) throw new Error('Failed to get response from provider');

            const toolNames = result.toolExecutions?.map((e: any) => e.toolName) || [];
            debugLog('Tool calls:', toolNames.join(', '));

            const step = stepSignature(result.toolExecutions);
            repeats = step && step === previousStep ? repeats + 1 : 0;
            previousStep = step;

            if (test.hasFinished) {
              stop();
              return;
            }

            if (repeats >= 2) {
              tag('warning').log('The same step keeps repeating, running final review...');
              stop();
              return;
            }

            if (iteration >= MAX_ITERATIONS) {
              tag('warning').log('Max iterations reached, running final review...');
              stop();
            }
          },
          {
            maxAttempts: MAX_ITERATIONS,
            catch: async ({ error, stop }) => {
              tag('error').log(`Test execution error: ${error}`);
              stop();
            },
          }
        );

        try {
          await this.finalReview(test);
        } catch (error) {
          tag('error').log(`Final review failed: ${error}`);
        }
      }
    );
    this.finishTest(test);
    const meta: Record<string, string | undefined> = {
      endpoint: test.startUrl,
      style: test.style,
      sessionName: test.sessionName,
    };
    await this.reporter.reportTest(test, meta);

    return { success: test.isSuccessful };
  }

  private finishTest(test: Test): void {
    if (!test.hasFinished) {
      test.finish(TestResult.FAILED);
    }
    tag('info').log(`Finished: ${test.scenario}`);
    tag('multiline').log(test.getPrintableNotes().join('\n'));

    if (test.isSuccessful) {
      tag('success').log(`Passed: ${test.scenario}`);
    } else if (test.isSkipped) {
      tag('warning').log(`Skipped: ${test.scenario}`);
    } else {
      tag('error').log(`Failed: ${test.scenario}`);
    }
  }

  private async finalReview(test: Test): Promise<void> {
    const notes = test.notesToString() || 'No notes recorded.';
    const requestLog = this.requestState.toLog() || 'No requests made.';
    const hasFailedNotes = test.getCheckedNotes().some((n) => n.status === TestResult.FAILED);
    const isUnfinished = !test.hasFinished;

    if (!hasFailedNotes && !isUnfinished) return;

    tag('info').log('Running final review...');

    const schema = z.object({
      summary: z.string().describe(REPORT_MESSAGE_RULE),
      goalsAchieved: z.boolean().describe('Whether the main goal of the scenario was accomplished; an expected outcome that deviates only in a minor way does not make this false'),
      failuresCritical: z.boolean().describe('Whether any assertion failures are critical enough to fail the test'),
      details: z.string().describe('What failed and why it is or is not critical, in at most two short sentences of plain product words'),
    });

    const model = this.provider.getAgenticModel('curler');
    const response = await this.provider.generateObject(
      [
        {
          role: 'system',
          content: this.buildFinalReviewSystemPrompt(test.startUrl),
        },
        {
          role: 'user',
          content: dedent`
            Scenario: ${test.scenario}

            Expected outcomes:
            ${test.expected.map((e) => `- ${e}`).join('\n')}

            <notes>
            ${notes}
            </notes>

            <request_log>
            ${requestLog}
            </request_log>

            Evaluate:
            1. Were the expected outcomes achieved based on the request results?
            2. Are any assertion failures critical (wrong status codes, missing core data) or minor (optional fields, cosmetic)?
            3. Should the test pass or fail overall?
          `,
        },
      ],
      schema,
      model,
      { agentName: 'curler', telemetryFunctionId: 'curler.finalReview' }
    );

    const result = response?.object;
    if (!result) return;

    test.summary = result.summary;
    test.addNote(`Review: ${result.details}`);

    if (result.goalsAchieved && !result.failuresCritical) {
      test.addNote(result.summary, TestResult.PASSED);
      test.finish(TestResult.PASSED);
    } else {
      test.addNote(result.summary, TestResult.FAILED);
      test.finish(TestResult.FAILED);
    }
  }

  private buildTestPrompt(test: Test, opts: CurlerTestOptions): string {
    let prompt = dedent`
      <task>
      SCENARIO: ${test.scenario}

      EXPECTED OUTCOMES:
      ${test.expected.map((e) => `- ${e}`).join('\n')}

      PLANNED STEPS:
      ${test.plannedSteps.map((s) => `- ${s}`).join('\n')}

      ENDPOINT: ${test.startUrl}

      Execute the test by making HTTP requests using the request tool.
      Use verifyStructure and verifyData to check responses.
      Use record to document findings.
      Use finish when all goals are achieved.
      Use stop only if the scenario is fundamentally impossible.
      </task>
    `;

    if (opts.focus) {
      prompt += dedent`

        <focus>
        This run is about one thing the user asked to test: "${opts.focus}"
        Check what the scenario says about it. Everything else in the request is setup: send valid values for it and do not report on it.
        </focus>
      `;
    }

    if (opts.sampleRequests?.length) {
      prompt += dedent`

        <sample_requests>
        Requests the user supplied for this API:
        ${opts.sampleRequests.render()}
        </sample_requests>
      `;
    }

    if (opts.specDefinition) {
      let specBlock = `\n\n<api_spec>\n${opts.specDefinition}\n</api_spec>`;
      if (opts.baseEndpoint) {
        specBlock += dedent`

          <path_mapping>
          IMPORTANT: The spec shows absolute paths (e.g. /api/v2/{project_id}/suites) but the base URL is ${opts.baseEndpoint}.
          The request tool prepends the base URL automatically.
          Use ONLY the relative path after the base prefix: e.g. /suites, /suites/{id} — NOT the full spec path.
          </path_mapping>
        `;
      }
      prompt += specBlock;
    }

    return prompt;
  }

  private buildSystemPrompt(hasSpec = true, url = ''): string {
    let noSpecNote = '';
    if (!hasSpec) {
      noSpecNote = dedent`

        <context>
        No OpenAPI spec is available for this API and there is no schemaFor tool here.
        Learn the response shape from each response and write Zod schemas from what you observe.
        </context>
      `;
    }

    return dedent`
      <role>
      You are a senior API test engineer. Execute HTTP requests to test API endpoints.
      Validate responses against expectations.
      </role>

      <approach>
      1. Use the request tool to make HTTP calls — response preview shows first 500 chars
      2. If you need a related endpoint (e.g., to create prerequisite data), use schemaFor to discover it
      3. Extract IDs and key values from the response preview to chain requests
      4. After each request, use verifyStructure with a Zod schema to validate response shape
         Example: schema = "z.object({ id: z.number(), name: z.string(), items: z.array(z.string()) })"
         Use z.any() for fields you don't care about, z.optional() for nullable fields
      5. Use verifyData with expect() assertions to check specific values
         The "response" variable is the full parsed JSON body — use the structure from verifyStructure to access nested fields correctly
         Example: "expect(response.name).toBe('Test Suite')"
         Example: "expect(response.data.items).toHaveLength(3)"
         Example: "expect(response.status).not.toBe('deleted')"
      6. Use record to document findings and observations
      7. Use finish when all test goals are achieved and verified
      8. Use stop only if the scenario cannot be completed at all
      </approach>

      <rules>
      - Always check HTTP status codes from the request tool result
      - Never send a rejected request again unchanged: fix what its error message points at, or record the outcome and move on
      - After each request, verify structure with a Zod schema matching the API spec
      - Use verifyData with expect() for value assertions — "response" is the full parsed JSON, use the structure returned by verifyStructure to access the correct paths
      - For CRUD tests: create first, extract ID from preview, then read/update/delete
      - Chain requests logically — extract IDs from response preview
      - Record important findings as you go
      - Be precise about what you expect vs what you observe
      - If a test requires data from another endpoint, use schemaFor to look it up before guessing
      - Treat existing records, sample data, and IDs supplied by the plan as read-only
      - Before PUT, PATCH, DELETE, archive, or another destructive request, create the target inside the current scenario and mutate only that target
      - This also applies when testing an unsupported method: the server may unexpectedly accept it, so never probe destructively against pre-existing data
      - If a scenario-owned target cannot be created, use stop rather than risking existing data
      </rules>
      ${noSpecNote}

      ${RulesLoader.loadRules('curler', ['report-message'], url)}
    `;
  }

  private buildFinalReviewSystemPrompt(url: string): string {
    return dedent`
      You evaluate API test results.
      Analyze notes and request log to determine if test goals were achieved.
      Decide if assertion failures are critical (should fail the test) or minor (test still passes).

      
      Status code rules:
      - 500+ errors are always critical failures regardless of test type
      - 4xx codes (400, 403, 404, 412, 422, etc.) are NOT failures by themselves — different APIs return different 4xx codes for similar situations, so do not be strict about the exact 4xx code
      
      For positive tests (creating/updating data):
      - Focus on whether the expected data was actually saved correctly
      - Never trust POST/PUT/PATCH response alone — a follow-up GET must confirm the data was persisted
      - The real measure of success is the data state verified via GET, not the write response or status code
      
      For negative tests (invalid input, unauthorized access):
      - PUT and PATCH methods are usually the same so do not treat them differently.
      - Verify the invalid data was NOT created — check with GET to ensure nothing was saved by accident
      - Any 4xx response that correctly rejects the request is acceptable

      Critical failures: 500+ errors, data not saved in positive tests, invalid data accidentally created in negative tests, broken CRUD operations.
      Minor failures: optional fields missing, cosmetic differences, extra fields in response, different-than-expected 4xx code.

      A test fails only when its main goal was not reached or a failure is critical. Minor failures keep the test passing; name them in the summary.

      ${RulesLoader.loadRules('curler', ['report-message'], url)}
    `;
  }
}

function stepSignature(executions: any[] = []): string {
  if (!executions.length) return '';
  return JSON.stringify(executions.map((execution) => [execution.toolName, execution.input]));
}

interface CurlerTestOptions {
  specDefinition?: string;
  baseEndpoint?: string;
  searchSpec?: (query: string) => string;
  hasSpec?: boolean;
  focus?: string;
  sampleRequests?: SampleRequests;
}

export type { CurlerTestOptions };
