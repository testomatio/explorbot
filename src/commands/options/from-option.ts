import { diffRequest } from '../../utils/git-diff.js';
import { BaseOption } from './base-option.js';

export class FromOption extends BaseOption {
  flags = '--from <branch>';
  description = 'Branch with the changes for diff and --diff: a branch, tag or commit, read without checking it out. Default: what is checked out, with uncommitted changes';

  protected apply(options: Record<string, any>): void {
    if (!options.from) return;
    diffRequest.from = options.from;
  }
}
