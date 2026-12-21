import type { ArtifactEntry } from '../../../src/artifact-index.ts';
import { Plan, Test } from '../../../src/test-plan.ts';
import { SessionBridge } from '../../../src/tui/bridge.ts';
import { TuiStore } from '../../../src/tui/store.ts';

export function fakeSession(options: { plan?: boolean } = {}) {
  let plan: Plan | undefined;
  if (options.plan) {
    plan = new Plan('Sign in flows');
    plan.addTest(new Test('Sign in with valid credentials', 'high', ['Dashboard is shown'], '/login', ['Fill email', 'Fill password', 'Click Sign in']));
    plan.addTest(new Test('Reject a wrong password', 'normal', ['Error message is shown'], '/login'));
    plan.addTest(new Test('Reset a forgotten password', 'low', ['Reset email sent'], '/login'));
    plan.tests[0].status = 'done';
    plan.tests[0].result = 'passed';
    plan.tests[1].status = 'in_progress';
  }
  const executed: string[] = [];
  const explorBot: any = {
    agentCaptain: () => ({ setCommandExecutor() {} }),
    stateManager: () => ({ getKnownUrls: () => [], getCurrentState: () => ({ url: '/login', fullUrl: 'https://app.example.test/login', title: 'Sign in · Example', h1: 'Welcome back' }) }),
    getProvider: () => ({ getConfiguredModels: () => ({ model: 'claude-haiku-5-5', agenticModel: 'claude-haiku-5-5', visionModel: 'claude-haiku-5-5' }) }),
    getCurrentPlan: () => plan,
    setUserResolve() {},
    visitInitialState: async () => {},
    getPlansDir: () => '/nonexistent',
    getConfig: () => ({ playwright: { browser: 'chromium' }, ai: { model: 'claude-haiku-5-5' }, reporter: { html: true } }),
    knowledgeTracker: () => ({ listAllKnowledge: () => [] }),
    experienceTracker: () => ({ getAllExperience: () => [] }),
  };
  const bridge = new SessionBridge(explorBot, new TuiStore());
  bridge.commandHandler.executeCommand = async (command: string) => {
    executed.push(command);
  };
  const files: ArtifactEntry[] = [];
  bridge.artifacts.list = (kind) => files.filter((entry) => entry.kind === kind);
  bridge.artifacts.read = (entry) => `# ${entry.path}`;
  return { bridge, explorBot, executed, plan, files };
}
