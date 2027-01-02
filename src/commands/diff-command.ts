import { type ChangeDigest, isDigestFile, readDigestFile } from '../utils/change-digest.ts';
import { resolveReviewRepo } from '../utils/docs-repo.ts';
import { diffRequest, isChangeSetEmpty, readChangeSet } from '../utils/git-diff.ts';
import { tag } from '../utils/logger.js';
import { relativeToCwd } from '../utils/next-steps.ts';
import { BaseCommand, type Suggestion } from './base-command.js';

export class DiffCommand extends BaseCommand {
  name = 'diff';
  description = 'Chart the code changes of the current branch into a change digest';
  options = [
    { flags: '--from <branch>', description: 'Branch with the changes (default: what is checked out)' },
    { flags: '--repo <source>', description: 'Repository under review: a checkout path or a git URL' },
  ];
  suggestions: Suggestion[] = [{ command: 'plan --diff <digest file>', hint: 'plan tests from the digest' }];

  async execute(args: string): Promise<void> {
    const { opts, args: remaining } = this.parseArgs(args);
    const repos = [...diffRequest.repos];
    if (opts.repo) repos.push(String(opts.repo));

    const digest = await this.resolveDigest(remaining[0] || diffRequest.source, opts.from as string | undefined, repos);
    if (!digest) return;

    tag('multiline').log(digest.markdown);
    if (digest.path) tag('success').log(`Change digest: ${relativeToCwd(digest.path)}`);
  }

  async resolveDigest(source?: string, from = diffRequest.from, repos: string[] = diffRequest.repos): Promise<ChangeDigest | null> {
    if (source && isDigestFile(source)) {
      tag('info').log(`Using change digest ${source}`);
      const digest = readDigestFile(source);
      return digest;
    }

    const reviewed = [...repos];
    if (reviewed.length === 0) reviewed.push(process.cwd());
    const changes = readChangeSet(
      source || undefined,
      reviewed.map((repo) => resolveReviewRepo(repo, from))
    );
    if (isChangeSetEmpty(changes)) {
      tag('info').log(`No changes against ${changes.base}`);
      return null;
    }
    if (changes.dirty) {
      tag('warning').log('The working tree has uncommitted changes: they are part of the diff, but a deploy preview runs only pushed commits, so the plan may cover code the preview does not have');
    }

    const digest = await this.explorBot.agentOdysseus().chart(changes);
    const commits = changes.repos.reduce((sum, repo) => sum + repo.commits.length, 0);
    const files = changes.repos.reduce((sum, repo) => sum + repo.files.length, 0);
    digest.summary = `${changes.base}...${changes.repos[0].branch} (${commits} commits, ${files} files)`;
    if (changes.dirty) digest.summary += ', with uncommitted changes';
    return digest;
  }
}
