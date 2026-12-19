import { PropsTracker } from '../../props-tracker.js';
import { BaseOption } from './base-option.js';

export class PropsOption extends BaseOption {
  flags = '--no-props';
  description = 'Do not check the properties in the props/ folder during this run';

  protected apply(options: Record<string, any>): void {
    if (options.props === false) PropsTracker.disabled = true;
  }
}
