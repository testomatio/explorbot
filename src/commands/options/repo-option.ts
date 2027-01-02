import { diffRequest } from '../../utils/git-diff.js';
import { BaseOption } from './base-option.js';

export class RepoOption extends BaseOption {
  flags = '--repo <source>';
  description = 'Repository under review for --diff: a checkout path or a git URL (optionally /tree/<branch>), default: the git root of the working directory. Repeatable';
  collect = (value: string, previous: string[] = []) => [...previous, value];

  protected apply(options: Record<string, any>): void {
    if (!options.repo) return;
    diffRequest.repos = options.repo;
  }
}
