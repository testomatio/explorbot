export const DEADLINE_RESERVE_MS = 3 * 60_000;
export const DEADLINE_TEST_ALLOWANCE_MS = 5 * 60_000;

export class TimeBudget {
  private readonly cutoffAt: number;

  constructor(minutes: number) {
    this.cutoffAt = Date.now() + minutes * 60_000 - DEADLINE_RESERVE_MS - DEADLINE_TEST_ALLOWANCE_MS;
  }

  static fromOption(value?: string): TimeBudget | undefined {
    const minutes = Number.parseInt(value || process.env.EXPLORBOT_MAX_DURATION || '', 10);
    if (!minutes) return undefined;
    return new TimeBudget(minutes);
  }

  spent(): boolean {
    return Date.now() >= this.cutoffAt;
  }
}
