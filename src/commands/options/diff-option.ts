import { diffRequest } from '../../utils/git-diff.js';
import { BaseOption } from './base-option.js';

export class DiffOption extends BaseOption {
  flags = '--diff [base]';
  description = "Work on the code changes of the current branch: a git ref to compare with (default: origin's default branch) or a change digest file written by the diff command";

  protected apply(options: Record<string, any>): void {
    if (!options.diff) return;
    diffRequest.source = '';
    if (typeof options.diff === 'string') diffRequest.source = options.diff;
  }
}
