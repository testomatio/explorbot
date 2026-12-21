import { afterEach, describe, expect, it } from 'bun:test';
import { executionController } from '../../../src/execution-controller.ts';
import { fakeSession } from './fixtures.ts';

afterEach(() => {
  executionController.reset();
  executionController.clearInputCallback();
});

describe('SessionBridge', () => {
  it('stops the run when esc is pressed on the pause question and continues on enter', async () => {
    const { bridge } = fakeSession();
    bridge.attach(async () => {});
    executionController.startExecution();
    bridge.store.set({ phase: 'running', operation: { label: '/test', startedAt: Date.now() } });

    executionController.interrupt();
    const resumed = executionController.waitIfPaused();
    await Bun.sleep(0);
    expect(bridge.store.get().phase).toBe('asking');
    await bridge.submit('');
    await resumed;
    expect(executionController.getAbortSignal()?.aborted).toBe(false);

    executionController.interrupt();
    const stopped = executionController.waitIfPaused();
    await Bun.sleep(0);
    bridge.interrupt();
    await expect(stopped).rejects.toThrow('Stopped by user');
    expect(executionController.isStopRequested()).toBe(true);
    bridge.detach();
  });

  it('runs a command when idle and returns to idle', async () => {
    const { bridge, executed } = fakeSession();
    await bridge.submit('/research');
    expect(executed).toEqual(['/research']);
    expect(bridge.store.get().phase).toBe('idle');
  });

  it('queues input while a command runs and drains it afterwards', async () => {
    const { bridge, executed } = fakeSession();
    let release: () => void = () => {};
    bridge.commandHandler.executeCommand = async (command: string) => {
      executed.push(command);
      if (command === '/test *') await new Promise<void>((resolve) => (release = resolve));
    };
    const running = bridge.submit('/test *');
    await Promise.resolve();
    await bridge.submit('/research');
    expect(bridge.store.get().queue).toEqual(['/research']);
    release();
    await running;
    expect(executed).toEqual(['/test *', '/research']);
    expect(bridge.store.get().queue).toEqual([]);
  });

  it('opens an overlay instead of running commands that would draw their own UI', async () => {
    const { bridge, executed } = fakeSession();
    await bridge.submit('/plans');
    expect(executed).toEqual([]);
    expect(bridge.store.get().overlay).toEqual({ type: 'artifacts', kind: 'plans' });
  });

  it('answers a pending agent question with the submitted text', async () => {
    const { bridge, executed } = fakeSession();
    bridge.attach(async () => {});
    const answer = executionController.requestInput('Which account?');
    expect(bridge.store.get().ask).toBe('Which account?');
    await bridge.submit('use admin');
    expect(await answer).toBe('use admin');
    expect(executed).toEqual([]);
    expect(bridge.store.get().ask).toBeNull();
    bridge.detach();
  });

  it('answers a pending question with skip on ctrl+s and stop on ctrl+c', async () => {
    const { bridge } = fakeSession();
    bridge.attach(async () => {});
    bridge.store.set({ phase: 'running', operation: { label: '/test *', startedAt: Date.now() } });
    const skipped = executionController.requestInput('Test interrupted');
    bridge.control('skip');
    expect(await skipped).toBe('skip');

    const stopped = executionController.requestInput('Test interrupted');
    bridge.stop();
    expect(await stopped).toBeNull();
    expect(executionController.isStopRequested()).toBe(true);
    expect(bridge.store.get().phase).toBe('stopping');
    bridge.detach();
  });

  it('exits on /exit even while an agent waits for an answer', async () => {
    const { bridge } = fakeSession();
    let exited = false;
    bridge.attach(async () => {
      exited = true;
    });
    executionController.requestInput('Anything else?');
    await bridge.submit('/exit');
    expect(exited).toBe(true);
    bridge.detach();
  });

  it('treats plain exit as an answer while an agent waits, and empty enter as no answer', async () => {
    const { bridge } = fakeSession();
    let exited = false;
    bridge.attach(async () => {
      exited = true;
    });
    const first = executionController.requestInput('What next?');
    await bridge.submit('exit');
    expect(await first).toBe('exit');
    const second = executionController.requestInput('Press enter to continue');
    await bridge.submit('');
    expect(await second).toBeNull();
    expect(exited).toBe(false);
    bridge.detach();
  });

  it('does not leave an agent question hanging when a command ends or a new one is asked', async () => {
    const { bridge } = fakeSession();
    bridge.attach(async () => {});
    const replaced = executionController.requestInput('first');
    executionController.requestInput('second');
    expect(await replaced).toBeNull();
    expect(bridge.store.get().ask).toBe('second');
    await bridge.submit('fine');

    let dangling: Promise<string | null> = Promise.resolve('unset');
    bridge.commandHandler.executeCommand = async () => {
      dangling = executionController.requestInput('left behind');
    };
    await bridge.submit('/research');
    expect(await dangling).toBeNull();
    expect(bridge.store.get().phase).toBe('idle');
    expect(bridge.store.get().ask).toBeNull();
    bridge.detach();
  });

  it('keeps draining the queue past commands that only open an overlay', async () => {
    const { bridge, executed } = fakeSession();
    let release: () => void = () => {};
    bridge.commandHandler.executeCommand = async (command: string) => {
      executed.push(command);
      if (command === '/test *') await new Promise<void>((resolve) => (release = resolve));
    };
    const running = bridge.submit('/test *');
    await Promise.resolve();
    await bridge.submit('/plans');
    await bridge.submit('/research');
    release();
    await running;
    expect(executed).toEqual(['/test *', '/research']);
  });

  it('runs a plan test by its position among enabled tests', async () => {
    const { bridge, plan, executed } = fakeSession({ plan: true });
    bridge.attach(async () => {});
    bridge.toggleTest(0);
    bridge.runTest(2);
    await Promise.resolve();
    expect(executed).toEqual(['/test 2']);
    expect(plan!.tests[0].enabled).toBe(false);
    bridge.detach();
  });

  it('toggles a test of the current plan', () => {
    const { bridge, plan } = fakeSession({ plan: true });
    bridge.toggleTest(2);
    expect(plan!.tests[2].enabled).toBe(false);
  });
});
