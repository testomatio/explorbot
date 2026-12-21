import { afterEach, describe, expect, it } from 'bun:test';
import { executionController } from '../../src/execution-controller.ts';

afterEach(() => {
  executionController.reset();
  executionController.clearInputCallback();
});

describe('ExecutionController pause gate', () => {
  it('lets work through when nothing was interrupted', async () => {
    executionController.startExecution();
    await executionController.waitIfPaused();
    expect(executionController.getAbortSignal()?.aborted).toBe(false);
  });

  it('asks once for every waiting call and continues with a fresh signal on enter', async () => {
    let asked = 0;
    executionController.setInputCallback(async () => {
      asked++;
      return null;
    });
    executionController.startExecution();
    executionController.interrupt();
    await Promise.all([executionController.waitIfPaused(), executionController.waitIfPaused(), executionController.waitIfPaused()]);
    expect(asked).toBe(1);
    expect(executionController.isInterrupted()).toBe(false);
    expect(executionController.getAbortSignal()?.aborted).toBe(false);
  });

  it('stops the run and rejects every later call on stop', async () => {
    executionController.setInputCallback(async () => 'stop');
    executionController.startExecution();
    executionController.interrupt();
    await expect(executionController.waitIfPaused()).rejects.toThrow('Stopped by user');
    expect(executionController.isStopRequested()).toBe(true);
    await expect(executionController.waitIfPaused()).rejects.toThrow('Stopped by user');
    expect(executionController.getAbortSignal()?.aborted).toBe(true);
  });

  it('hands a typed instruction to the next agent loop when no loop heard it', async () => {
    executionController.setInputCallback(async () => 'check the archive tab instead');
    executionController.startExecution();
    executionController.interrupt();
    await executionController.waitIfPaused();
    expect(executionController.getAbortSignal()?.aborted).toBe(false);
    expect(await executionController.handleInterrupt()).toBe('check the archive tab instead');
  });

  it('shares one question between a loop and a waiting call so the instruction is used once', async () => {
    let asked = 0;
    executionController.setInputCallback(async () => {
      asked++;
      return 'go back';
    });
    executionController.startExecution();
    executionController.interrupt();
    const [fromLoop] = await Promise.all([executionController.handleInterrupt(), executionController.waitIfPaused()]);
    expect(fromLoop).toBe('go back');
    expect(asked).toBe(1);
    expect(executionController.isInterrupted()).toBe(false);
  });

  it('gives new calls a fresh signal after skip while the loop has not taken the reply yet', async () => {
    executionController.startExecution();
    executionController.interrupt('skip');
    await executionController.waitIfPaused();
    expect(executionController.getAbortSignal()?.aborted).toBe(false);
    expect(await executionController.handleInterrupt()).toBe('skip');
  });
});

describe('ExecutionController', () => {
  it('gives work a fresh abort signal after the user answers an interrupt', async () => {
    executionController.setInputCallback(async () => 'try the other button');
    executionController.startExecution();
    executionController.interrupt();
    expect(executionController.getAbortSignal()?.aborted).toBe(true);

    expect(await executionController.handleInterrupt()).toBe('try the other button');
    expect(executionController.getAbortSignal()?.aborted).toBe(false);
    expect(executionController.isInterrupted()).toBe(false);
  });

  it('answers the next question with a reply given at interrupt time', async () => {
    let asked = false;
    executionController.setInputCallback(async () => {
      asked = true;
      return 'typed';
    });
    executionController.startExecution();
    executionController.interrupt('skip');
    expect(await executionController.handleInterrupt()).toBe('skip');
    expect(asked).toBe(false);
  });

  it('keeps a reply given at interrupt time away from unrelated questions', async () => {
    executionController.setInputCallback(async () => 'typed');
    executionController.startExecution();
    executionController.interrupt('skip');
    expect(await executionController.requestInput('Which account?')).toBe('typed');
    expect(await executionController.handleInterrupt()).toBe('skip');
    expect(await executionController.handleInterrupt()).toBe('typed');
  });

  it('keeps a stop request until the next execution starts', () => {
    executionController.startExecution();
    executionController.requestStop();
    expect(executionController.isStopRequested()).toBe(true);
    executionController.startExecution();
    expect(executionController.isStopRequested()).toBe(false);
  });
});
