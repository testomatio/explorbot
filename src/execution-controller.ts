import { EventEmitter } from 'node:events';
import * as readline from 'node:readline';
import { clearActivity } from './activity.ts';

const PAUSE_PROMPT = 'Paused. Enter continues · type an instruction · esc stops';
const STOP_WORDS = ['stop', 'exit'];

export type InputCallback = (prompt: string) => Promise<string | null>;

export class ExecutionController extends EventEmitter {
  private static instance: ExecutionController;
  private interrupted = false;
  private inputCallback: InputCallback | null = null;
  private interruptResolvers: Array<() => void> = [];
  private abortController: AbortController | null = null;
  private awaitingInput = false;
  private cannedReply: string | null = null;
  private stopRequested = false;
  private question: { reply: Promise<string | null>; heardByLoop: boolean } | null = null;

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
    this.stopRequested = false;
    this.cannedReply = null;
    this.abortController = new AbortController();
  }

  getAbortSignal(): AbortSignal | undefined {
    return this.abortController?.signal;
  }

  interrupt(reply?: string): void {
    clearActivity();
    if (reply) this.cannedReply = reply;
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

  requestStop(): void {
    this.stopRequested = true;
    this.interrupt('stop');
  }

  isStopRequested(): boolean {
    return this.stopRequested;
  }

  isAwaitingInput(): boolean {
    return this.awaitingInput;
  }

  isAskingAfterInterrupt(): boolean {
    return !!this.question;
  }

  isInterrupted(): boolean {
    return this.interrupted;
  }

  waitForInterrupt(): Promise<void> {
    if (this.interrupted) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.interruptResolvers.push(resolve);
    });
  }

  async waitIfPaused(): Promise<void> {
    if (this.stopRequested) throw stoppedError();
    if (!this.interrupted) return;
    if (this.cannedReply) {
      this.renewSignal();
      return;
    }
    const { reply, heardByLoop } = await this.askOnce(PAUSE_PROMPT, false);
    this.resume();
    if (this.stopRequested) throw stoppedError();
    const instruction = reply?.trim();
    if (!instruction) return;
    if (STOP_WORDS.includes(instruction.toLowerCase())) {
      this.requestStop();
      throw stoppedError();
    }
    if (heardByLoop) return;
    this.interrupted = true;
    this.cannedReply = instruction;
  }

  async checkInterrupt(): Promise<string | null> {
    if (!this.interrupted) return null;
    return this.handleInterrupt('Execution interrupted. What should we do instead?');
  }

  async handleInterrupt(prompt?: string): Promise<string | null> {
    const message = prompt || PAUSE_PROMPT;
    let userInput = this.cannedReply;
    if (!userInput) userInput = (await this.askOnce(message, true)).reply;
    this.resume();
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

  reset(): void {
    this.interrupted = false;
    this.interruptResolvers = [];
    this.abortController = null;
    this.awaitingInput = false;
    this.cannedReply = null;
    this.stopRequested = false;
    this.question = null;
  }

  private resume(): void {
    this.interrupted = false;
    this.cannedReply = null;
    this.renewSignal();
  }

  private renewSignal(): void {
    if (this.stopRequested) return;
    if (this.abortController?.signal.aborted) this.abortController = new AbortController();
  }

  private askOnce(prompt: string, fromLoop: boolean): Promise<{ reply: string | null; heardByLoop: boolean }> {
    if (!this.question) {
      const question = { reply: this.requestInput(prompt), heardByLoop: false };
      question.reply.finally(() => {
        if (this.question === question) this.question = null;
      });
      this.question = question;
    }
    const question = this.question;
    if (fromLoop) question.heardByLoop = true;
    return question.reply.then((reply) => ({ reply, heardByLoop: question.heardByLoop }));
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
}

export const executionController = ExecutionController.getInstance();

function stoppedError(): Error {
  const error = new Error('Stopped by user');
  error.name = 'AbortError';
  return error;
}
