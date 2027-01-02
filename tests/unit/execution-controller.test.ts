import { describe, expect, it } from 'bun:test';
import { executionController } from '../../src/execution-controller.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('ExecutionController deadlines', () => {
  it('ends nested work when the outer deadline passes', async () => {
    await executionController.withDeadline(20, () =>
      executionController.withDeadline(60000, async () => {
        const signal = executionController.getAbortSignal();
        await wait(60);
        expect(signal?.aborted).toBe(true);
        expect(executionController.isDeadlineExceeded()).toBe(true);
      })
    );
  });

  it('keeps the outer work going when only the nested deadline passes', async () => {
    await executionController.withDeadline(60000, async () => {
      await executionController.withDeadline(20, async () => {
        await wait(60);
        expect(executionController.isDeadlineExceeded()).toBe(true);
      });
      expect(executionController.isDeadlineExceeded()).toBe(false);
    });
  });
});
