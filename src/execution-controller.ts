import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import * as readline from 'node:readline';
import { clearActivity } from './activity.ts';

export type InputCallback = (prompt: string) => Promise<string | null>;

export class ExecutionController extends EventEmitter {
  private static instance: ExecutionController;
  private interrupted = false;
  private inputCallback: InputCallback | null = null;
  private interruptResolvers: Array<() => void> = [];
  private abortController: AbortController | null = null;
  private awaitingInput = false;
  private deadline = new AsyncLocalStorage<AbortSignal>();

  private constructor() {
    super();
  }

  static getInstance(): ExecutionController {
    if (!ExecutionController.instance) {
      ExecutionController.instance = new ExecutionController();
    }
    return ExecutionController.instance;
  }

  setInputCallback(callback: InputCallback): void {
    this.inputCallback = callback;
  }

  hasInputCallback(): boolean {
    return !!this.inputCallback;
  }

  clearInputCallback(): void {
    this.inputCallback = null;
  }

  startExecution(): void {
    this.interrupted = false;
    this.abortController = new AbortController();
  }

  getAbortSignal(): AbortSignal | undefined {
    const execution = this.abortController?.signal;
    const deadline = this.deadline.getStore();
    if (!execution || !deadline) return execution || deadline;
    return AbortSignal.any([execution, deadline]);
  }

  async withDeadline<T>(ms: number, work: () => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const signals = [controller.signal];
    const outer = this.deadline.getStore();
    if (outer) signals.push(outer);
    try {
      return await this.deadline.run(AbortSignal.any(signals), work);
    } finally {
      clearTimeout(timer);
    }
  }

  isDeadlineExceeded(): boolean {
    return !!this.deadline.getStore()?.aborted;
  }

  throwIfDeadlineExceeded(): void {
    this.deadline.getStore()?.throwIfAborted();
  }

  interrupt(): void {
    clearActivity();
    if (this.interrupted) return;
    this.interrupted = true;
    this.abortController?.abort();
    this.emit('interrupt');
    for (const resolve of this.interruptResolvers) {
      resolve();
    }
    this.interruptResolvers = [];
    this.emit('idle');
  }

  isAwaitingInput(): boolean {
    return this.awaitingInput;
  }

  isInterrupted(): boolean {
    return this.interrupted || this.isDeadlineExceeded();
  }

  waitForInterrupt(): Promise<void> {
    if (this.interrupted) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.interruptResolvers.push(resolve);
    });
  }

  async checkInterrupt(): Promise<string | null> {
    if (!this.interrupted) return null;

    const userInput = await this.requestInput('Execution interrupted. What should we do instead?');
    this.interrupted = false;
    return userInput;
  }

  async handleInterrupt(prompt?: string): Promise<string | null> {
    const message = prompt || 'Execution interrupted. Enter new instruction (or "stop"/"exit" to cancel):';
    const userInput = await this.requestInput(message);
    this.interrupted = false;
    return userInput;
  }

  async requestInput(prompt: string): Promise<string | null> {
    if (!this.inputCallback) {
      return await this.readlineInput(prompt);
    }

    this.awaitingInput = true;
    try {
      return await this.inputCallback(prompt);
    } finally {
      this.awaitingInput = false;
    }
  }

  private async readlineInput(prompt: string): Promise<string | null> {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return new Promise<string | null>((resolve) => {
      rl.question(`${prompt}\n> `, (answer) => {
        rl.close();
        const trimmed = answer.trim();
        resolve(trimmed || null);
      });
    });
  }

  reset(): void {
    this.interrupted = false;
    this.interruptResolvers = [];
    this.abortController = null;
    this.awaitingInput = false;
  }
}

export const executionController = ExecutionController.getInstance();
