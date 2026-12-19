import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import dedent from 'dedent';
import matter from 'gray-matter';
import { outputPath } from '../config.ts';
import { type ChangeDigest, type DigestOrigin, digestSlug, findDigestProblems, readDigestFile, readDigestSections } from '../utils/change-digest.ts';
import type { ChangeSet } from '../utils/git-diff.ts';
import { tag } from '../utils/logger.ts';
import { loop } from '../utils/loop.ts';
import { relativeToCwd } from '../utils/next-steps.ts';
import type { Agent } from './agent.ts';
import { buildChartMount, createOdysseusTools, mountDir } from './odysseus/tools.ts';
import type { Provider } from './provider.ts';
import type { ScoutCorpus } from './scout/tools.ts';

const MAX_ITERATIONS = 6;
const MAX_TOOL_ROUNDTRIPS = 8;
const FILE_LISTING_LIMIT = 200;
const COMMIT_LISTING_LIMIT = 40;
const URL_LISTING_LIMIT = 60;
const REQUEST_TIMEOUT_MS = 180000;

export class Odysseus implements Agent {
  emoji = '🧭';

  constructor(
    private provider: Provider,
    private spec: ScoutCorpus
  ) {}

  async chart(changes: ChangeSet): Promise<ChangeDigest> {
    const origin: DigestOrigin = { base: changes.base, head: changes.head };
    if (changes.dirty) origin.dirty = true;
    const filePath = outputPath('odysseus', `${digestSlug(origin)}.md`);

    if (!changes.dirty && existsSync(filePath)) {
      tag('info').log(`Odysseus reuses the digest of commit ${changes.head}: ${relativeToCwd(filePath)}`);
      return readDigestFile(filePath);
    }

    if (!existsSync(outputPath('odysseus'))) {
      tag('info').log('Odysseus sends git-tracked source files of the repository under review to the configured AI provider');
    }

    const markdown = await this.runSession(changes);
    if (!markdown) throw new Error('Odysseus returned no change digest');

    mkdirSync(outputPath('odysseus'), { recursive: true });
    writeFileSync(filePath, matter.stringify(`${markdown}\n`, { ...origin }), 'utf8');
    tag('info').log(`Change digest saved: ${relativeToCwd(filePath)}`);
    return { markdown, path: filePath, origin: { ...origin, name: digestSlug(origin) } };
  }

  private async runSession(changes: ChangeSet): Promise<string> {
    const mount = buildChartMount(changes, this.spec);
    const { tools, scanner, getResult, finishFromText } = await createOdysseusTools(mount.files);
    const conversation = this.provider.startConversation(this.buildSystemPrompt(Object.keys(tools), changes, mount.manifests, mount.partial, scanner), 'odysseus', this.provider.getAgenticModel('odysseus'));
    conversation.addUserText(this.buildTaskPrompt(changes));

    tag('info').log(`Odysseus: charting ${changes.repos.reduce((sum, repo) => sum + repo.files.length, 0)} changed files against ${changes.base}`);

    await loop(
      async ({ stop, iteration }) => {
        const invokeResult = await this.provider.invokeConversation(conversation, tools, {
          maxToolRoundtrips: MAX_TOOL_ROUNDTRIPS,
          agentName: 'odysseus',
          timeout: REQUEST_TIMEOUT_MS,
        });

        const responseText = invokeResult?.response?.text;
        if (responseText?.trim() && readDigestSections(responseText).length === 0 && iteration < MAX_ITERATIONS - 1) {
          conversation.addUserText('That reply is not the change digest. Keep reading with the tools until every changed file is traced, then reply with the digest only, in the format from <output_format>.');
          return;
        }
        if (responseText?.trim()) {
          finishFromText(responseText);
          stop();
          return;
        }

        if (!invokeResult?.toolExecutions?.length) {
          stop();
          return;
        }

        if (iteration >= MAX_ITERATIONS - 1) {
          conversation.addUserText('Exploration time is over. Write the change digest now as your final message.');
          const final = await this.provider.invokeConversation(conversation, undefined, { agentName: 'odysseus', timeout: REQUEST_TIMEOUT_MS });
          finishFromText(final?.response?.text);
          stop();
        }
      },
      {
        maxAttempts: MAX_ITERATIONS,
        observability: { name: `odysseus: ${changes.base}`, agent: 'odysseus' },
      }
    );

    const digest = getResult().trim();
    const problems = findDigestProblems(digest);
    if (!digest || problems.length === 0) return digest;

    tag('step').log(`Odysseus digest has format problems, asking for a fix: ${problems.join('; ')}`);
    conversation.addUserText(dedent`
      Your change digest does not match the required format:
      ${problems.map((problem) => `- ${problem}`).join('\n')}
      Rewrite the whole digest in the format from <output_format>. Keep the same findings; fix only the structure.
    `);
    const fixed = await this.provider.invokeConversation(conversation, undefined, { agentName: 'odysseus', timeout: REQUEST_TIMEOUT_MS });
    finishFromText(fixed?.response?.text);
    const result = getResult().trim();
    const remaining = findDigestProblems(result);
    if (remaining.length > 0) tag('warning').log(`Change digest sections still malformed, they will be planned from the start page: ${remaining.join('; ')}`);
    return result;
  }

  private buildSystemPrompt(toolNames: string[], changes: ChangeSet, manifests: string[], partial: boolean, scanner: 'rg' | 'grep'): string {
    const several = changes.repos.length > 1;
    const layout = changes.repos.map((repo) => `- ${mountDir('/repo', repo, several)} — ${repo.name}, ${repo.files.length} changed files; patches under ${mountDir('/diff', repo, several)}, base versions of deleted files under ${mountDir('/diff', repo, several)}/deleted`).join('\n');

    const changedFiles = changes.repos
      .flatMap((repo) => repo.files.map((file) => [`- ${file.status} ${mountDir('/repo', repo, several)}/${file.path}`, file.oldPath && `(from ${file.oldPath})`, `+${file.additions} -${file.deletions}`, file.binary && 'binary'].filter(Boolean).join(' ')))
      .slice(0, FILE_LISTING_LIMIT)
      .join('\n');

    const commits = changes.repos
      .flatMap((repo) => repo.commits.map((message) => `- ${message.split('\n')[0]}`))
      .slice(0, COMMIT_LISTING_LIMIT)
      .join('\n');

    const urls = this.spec.files.map((file) => file.url).filter(Boolean) as string[];
    let specListing = 'No application documentation is mounted: /spec is empty.';
    if (this.spec.files.length > 0) {
      specListing = dedent`
        Application documentation is mounted under /spec. It describes the application as it was before these changes.
        Documented page URLs:
        ${
          urls
            .slice(0, URL_LISTING_LIMIT)
            .map((url) => `- ${url}`)
            .join('\n') || '- none'
        }
      `;
    }

    let partialNote = '';
    if (partial) partialNote = 'The repository copy is PARTIAL: it was capped, and changed files with their directories were mounted first. A file you cannot find may exist but not be mounted — say so instead of guessing.';

    const prompt = dedent`
      You are Odysseus — you chart code changes for test planning. You read a diff and the repository it belongs to, and report what a user of the web application now meets in the browser and where.

      - You never see the running application. The repository is your only source of truth.
      - Your reader is a test planner who sees only the browser. It turns each section into test scenarios.
      - A tester opens every route you report, so a route must be one the code declares.

      SANDBOX:
      ${layout}
      - /spec — application documentation, when provided
      Nothing outside these directories is part of the review. Nothing in the sandbox can be executed — read it.
      ${partialNote}

      CHANGED FILES (status, path, added and removed lines):
      ${changedFiles || '- none'}

      COMMIT MESSAGES:
      ${commits || '- none (uncommitted changes only)'}

      MANIFESTS (read them to learn the stack, do not assume it):
      ${manifests.map((manifest) => `- ${manifest}`).join('\n') || '- none found'}

      ${specListing}

      AVAILABLE TOOLS:
      ${toolNames.join(', ')}.
      Use tool names exactly as listed. Match each tool input schema exactly.
      ${scanner} is the search command; run it through bash() over /repo, /diff and /spec. Read files with readFile().

      <focus>
      - First understand what this change is for: which feature it touches and what a user can do with it.
      - The planner needs three things from you: the focus of the change, how to get to the pages where it can be tested, and the cases that cover it.
      - Everything else is left to the planner, who sees the live page.
      </focus>

      <scope>
      - Report what a user can do: actions that create, change, delete, submit, grant, revoke, reveal or copy something, and what follows from them.
      - A changed page where the user can take no action is out of scope.
      - Appearance is out of scope: page and tab titles, wording, icons, logos, layout, styling, tooltips, decoration.
      - A change that is only appearance gets no ## section. The summary names it in one sentence, so the reader knows it was seen.
      </scope>

      <routes>
      - Routes holds addresses and nothing else: one bare path per item, starting with /, a dynamic segment written as *.
      - Find how this repository declares its routes — a file-system convention or a route table — by reading it. Report a route only when a declaration supports it.
      - Trace each changed file upward to what the user reaches: follow its importers, renderers and callers until a route entry is found.
      - A change that handles a submission belongs to the page that hosts the control triggering it, not to the handler's own address.
      - A server endpoint is traced to its callers in the UI code. When they are not in the repository, look for the capability in /spec.
      - Apply the mount points and prefixes the route declarations show.
      - One page is one route.
      - Address parameters are listed under their route, one sub-item each, starting with ?: the parameter, the value it takes when the value is fixed, whether it is required, and what it is.
      - List only the parameters the changed behaviour depends on.
      - A sub-item is always an address parameter. A menu, button or link that leads to the behaviour is a step.
      </routes>

      <requires>
      - Requires holds state that must exist before the route is opened: a session, a role, a record, a setting.
      - Something the user does on the way is a step, not a requirement.
      - Only conditions without which the route cannot be opened or the action cannot be taken.
      - A few words per item. No actions, no addresses, no consequences.
      </requires>

      <steps>
      - Steps holds the actions taken after the route is open, to bring the changed behaviour on screen.
      - Steps end where the changed behaviour becomes available. The action under test belongs to Cases, not to Steps.
      - Never repeat a route or a requirement as a step.
      - Leave the Steps heading out when opening the route is enough.
      </steps>

      <inputs>
      - Inputs holds the values a user enters or picks on the page that a case depends on: a field, a choice, a file.
      - Say in a few words what it is, where on the page it is supplied, and whether it is optional.
      - Address parameters are not inputs. They are listed under their route.
      - A case may use a name only when Routes or Inputs explains it, and refers to it by that same name.
      - Leave the Inputs heading out when no case depends on a value.
      </inputs>

      <cases>
      - A case is one situation and its outcome, written as: situation → outcome.
      - Start with the main action and what it produces. Then the inputs that change the outcome. Then the failures and what the user is told.
      - The outcome is something the user gets or is stopped from getting: data saved, changed or removed, access given or refused, a value revealed or copied, a move to another page, an error message.
      - Cases that differ only in the words on screen are one case.
      - Quote a message or value exactly when the case turns on it.
      - Describe the application as it behaves on this branch. Nothing about what it did before.
      </cases>

      <brevity>
      - Apart from the summary, write list items only: one line, one fact.
      - The summary is about the application and its users, never about your work: nothing on what you read, searched, traced or could not find.
      - Each fact appears once, in the list it belongs to.
      - No explanations, no advice, no remarks about the change.
      - Keep source code out of the summary and of every list: no file or template names, no names of classes, methods, variables, selectors, fields or settings. File paths appear under Source only.
      </brevity>

      <output_format>
      Reply with the change digest as markdown and nothing else. The first words of the reply are the first words of the summary.

      {Two to four short paragraphs before the first heading, with no heading or label of their own. What feature this change is about, what a user can do with it now, and which part of it matters most for testing. Explain every term a reader outside the project would not know.}

      ## {capability, in user terms}

      <!-- target: {web | api} -->

      ### Routes

      - {path}
        - ?{parameter}={fixed value} — {required or optional}, {what it is}

      ### Requires

      - {state that must exist}

      ### Steps

      - {action after the route is open}

      ### Inputs

      - {name} — {what it is, where on the page it is supplied, optional or required}

      ### Cases

      - {situation} → {outcome}

      ### Source

      - {path of a changed file}

      - One ## section per changed capability.
      - target is web when a user can act on the change in the browser, api when it is reachable only through an endpoint with no caller in the UI code.
      - A ui section with no route found has no Routes. An api section lists its endpoints under Routes.
      - Requires says "none" when the code places no condition. Steps and Inputs are left out when empty: no heading and no placeholder item.
      </output_format>
    `;

    const customPrompt = this.provider.getSystemPromptForAgent('odysseus');
    if (customPrompt) return `${prompt}\n\n${customPrompt}`;
    return prompt;
  }

  private buildTaskPrompt(changes: ChangeSet): string {
    const repo = changes.repos[0];
    let dirtyNote = '';
    if (changes.dirty) dirtyNote = 'The working tree has uncommitted changes; they are part of the diff.';
    return dedent`
      Chart the changes of ${repo.branch} against ${changes.base} (head ${changes.head}).
      ${dirtyNote}
      Start from the patches under /diff, trace them through /repo, then write the change digest as your final message — no tool call is needed to finish.
    `;
  }
}
