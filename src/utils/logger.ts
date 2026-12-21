import fs from 'node:fs';
import path from 'node:path';
import { type Span, context, trace } from '@opentelemetry/api';
import chalk from 'chalk';
import debug from 'debug';
import dedent from 'dedent';
import stripAnsi from 'strip-ansi';
import wrapAnsi from 'wrap-ansi';
import { ConfigParser } from '../config.js';
import { Observability } from '../observability.ts';
import { RecentStepFilter } from './log-filters.ts';
import { parseMarkdownToTerminal } from './markdown-terminal.ts';

export type LogType = 'info' | 'success' | 'error' | 'warning' | 'debug' | 'substep' | 'operation' | 'step' | 'multiline' | 'details' | 'html' | 'input' | 'data';

export interface TaggedLogEntry {
  type: LogType;
  content: string;
  timestamp?: Date;
  originalArgs?: any[];
  namespace?: string;
  maxLines?: number;
  emphasize?: boolean;
}

type LogEntry = TaggedLogEntry;

export interface LogDestination {
  isEnabled(): boolean;
  write(entry: TaggedLogEntry): void;
}

class DebugFilter {
  private patterns: { regex: RegExp; exclude: boolean }[] = [];
  private parsed = false;

  private parse(): void {
    if (this.parsed) return;
    this.parsed = true;

    const debugEnv = process.env.DEBUG || '';
    if (!debugEnv) return;

    const parts = debugEnv.split(/[\s,]+/).filter(Boolean);
    for (const part of parts) {
      const exclude = part.startsWith('-');
      const pattern = exclude ? part.slice(1) : part;
      const regex = this.patternToRegex(pattern);
      this.patterns.push({ regex, exclude });
    }
  }

  private patternToRegex(pattern: string): RegExp {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`);
  }

  isEnabled(namespace: string): boolean {
    this.parse();

    if (this.patterns.length === 0) return false;

    let enabled = false;
    for (const { regex, exclude } of this.patterns) {
      if (regex.test(namespace)) {
        enabled = !exclude;
      }
    }
    return enabled;
  }

  hasAnyPatterns(): boolean {
    this.parse();
    return this.patterns.length > 0;
  }
}

const debugFilter = new DebugFilter();

class ConsoleDestination implements LogDestination {
  private verboseMode = false;
  private forceEnabled = false;
  private quiet = false;
  private recentSteps = new RecentStepFilter();
  private width: number;
  private endsWithBlankLine = false;

  constructor() {
    this.width = process.stdout.columns || 80;
  }

  isEnabled(): boolean {
    if (this.quiet) return false;
    return this.forceEnabled || !process.env.INK_RUNNING;
  }

  forceEnable(enabled: boolean): void {
    this.forceEnabled = enabled;
  }

  setQuiet(enabled: boolean): void {
    this.quiet = enabled;
  }

  setVerboseMode(enabled: boolean): void {
    this.verboseMode = enabled;
  }

  write(entry: TaggedLogEntry): void {
    if (entry.type === 'debug') return;
    if (entry.type === 'html') return;
    if (entry.type === 'operation' && !this.verboseMode) return;
    if (entry.type === 'step' && !this.verboseMode) {
      const step = entry.originalArgs?.[0];
      const error = entry.originalArgs?.[1];
      if (error || step?.failed === true || step?.status === 'failed') return;
      if (this.recentSteps.shouldSuppress(entry.content)) return;
    }
    let content = entry.content;
    if (entry.type === 'multiline' || entry.type === 'details') {
      const cleaned = stripAnsi(dedent(entry.content));
      const parsed = parseMarkdownToTerminal(cleaned);

      content = `${chalk.dim('\n ┌'.padEnd(this.width, '─'))}\n${this.prefixLines(parsed, ' │ ', chalk.dim, false)}\n`;
    } else if (entry.type === 'success') {
      content = `${chalk.green(content)}\n`;
    } else if (entry.type === 'error') {
      content = `${chalk.red(content)}\n`;
    } else if (entry.type === 'warning') {
      content = chalk.yellow(content);
    } else if (entry.type === 'step') {
      content = this.prefixLines(content, '   ', chalk.gray);
    } else if (entry.type === 'operation') {
      content = this.prefixLines(content, '   · ', chalk.gray);
    } else if (entry.type === 'substep') {
      content = this.prefixLines(content, '   > ', chalk.gray);
    }
    if (entry.emphasize) content = `\n${content.trimEnd()}\n`;
    if (this.endsWithBlankLine) content = content.replace(/^\n+/, '');
    if (!content && this.endsWithBlankLine) return;
    console.log(content);
    this.endsWithBlankLine = !content || content.endsWith('\n');
  }

  private prefixLines(content: string, prefix: string, style: (s: string) => string, strip = true): string {
    const prefixWidth = stripAnsi(prefix).length;
    const available = Math.max(20, this.width - prefixWidth);
    const lines = content
      .split('\n')
      .filter((line) => stripAnsi(line).trim() !== '')
      .flatMap((line) => {
        const text = strip ? stripAnsi(line) : line;
        const wrapped = wrapAnsi(text, available, { hard: true });
        return wrapped.split('\n').map((part) => style(`${prefix}${part}`));
      });
    if (lines.length > 10) {
      const remaining = lines.length - 10;
      return [...lines.slice(0, 10), chalk.gray(` │ --- +${remaining} lines ---`)].join('\n');
    }
    return lines.join('\n');
  }
}

class DebugDestination implements LogDestination {
  private verboseMode = false;

  isEnabled(): boolean {
    if (process.env.INK_RUNNING) return false;
    return this.verboseMode || debugFilter.hasAnyPatterns();
  }

  isNamespaceEnabled(namespace: string): boolean {
    if (this.verboseMode) return true;
    return debugFilter.isEnabled(namespace);
  }

  setVerboseMode(enabled: boolean): void {
    this.verboseMode = enabled;
    // the debug package reads DEBUG when it loads, so a namespace turned on later needs enabling by hand
    if (enabled) debug.enable(process.env.DEBUG || 'explorbot:*');
  }

  write(namespace: string, ...args: any[]): void {
    if (!this.isNamespaceEnabled(namespace)) return;
    debug(namespace).apply(null, args);
  }
}

class FileDestination implements LogDestination {
  private initialized = false;
  private logFilePath: string | null = null;

  isEnabled(): boolean {
    return true;
  }

  write(entry: TaggedLogEntry): void {
    if (entry.type === 'html') return;
    if (entry.type === 'multiline') return;

    this.ensureInitialized();
    if (this.logFilePath) {
      try {
        const timestamp = entry.timestamp?.toISOString() || new Date().toISOString();
        fs.appendFileSync(this.logFilePath, `[${timestamp}] [${entry.type.toUpperCase()}] ${entry.content}\n`);
      } catch (error) {
        console.warn('Failed to write to log file:', error);
      }
    }
  }

  private ensureInitialized(): void {
    if (this.initialized) return;

    try {
      const outputDir = ConfigParser.getInstance().getOutputDir();

      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }
      this.logFilePath = path.join(outputDir, 'explorbot.log');
      const timestamp = new Date().toISOString();
      fs.appendFileSync(this.logFilePath, `\n\n=== ExplorBot Session Started at ${timestamp} ===\n\n`);
      this.initialized = true;
    } catch {
      this.logFilePath = null;
    }
  }
}

class SpanDestination implements LogDestination {
  isEnabled(): boolean {
    return Observability.isTracing();
  }

  write(entry: TaggedLogEntry): void {
    if (entry.type !== 'step') return;
    const activeSpan = stepSpanParent;
    if (!activeSpan) return;
    const tracer = trace.getTracer('ai');
    const step = entry.originalArgs?.[0];
    const stepError = entry.originalArgs?.[1];
    if (!step?.toCode) {
      return;
    }
    const stepName = step?.title ? `I.${step.title}` : 'I.step';
    const stepInput = typeof step?.toCode === 'function' ? step.toCode() : entry.content;
    const errorFromStep = step?.error;
    const errorMessage =
      stepError && typeof stepError === 'object' && 'message' in stepError && typeof stepError.message === 'string'
        ? stepError.message
        : errorFromStep && typeof errorFromStep === 'object' && 'message' in errorFromStep && typeof errorFromStep.message === 'string'
          ? errorFromStep.message
          : stepError && typeof stepError === 'string'
            ? stepError
            : undefined;
    const stepOutput = errorMessage ? `failed: ${errorMessage}` : step?.status || (step?.failed ? 'failed' : step?.success ? 'success' : 'passed');
    const span = tracer.startSpan(stepName, undefined, trace.setSpan(context.active(), activeSpan));
    span.setAttribute('ai.toolCall.name', stepName);
    span.setAttribute('ai.toolCall.args', JSON.stringify({ command: stepInput }));
    span.setAttribute('ai.toolCall.result', JSON.stringify({ status: stepOutput }));
    span.setAttribute('log.timestamp', entry.timestamp?.toISOString() || new Date().toISOString());
    if (step) {
      try {
        const parsedStep = typeof step === 'string' ? JSON.parse(step) : step.simplify();
        span.setAttribute('ai.telemetry.metadata.step', JSON.stringify(parsedStep));
      } catch {
        span.setAttribute('ai.telemetry.metadata.step', '[unserializable step]');
      }
    }
    span.end();
  }
}

class ReactDestination implements LogDestination {
  private logPane: ((entry: LogEntry) => void) | null = null;
  private pendingLogs: TaggedLogEntry[] = [];
  private debugMode = false;

  isEnabled(): boolean {
    return this.logPane !== null;
  }

  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
  }

  isDebugMode(): boolean {
    return this.debugMode;
  }

  private shouldWrite(entry: TaggedLogEntry): boolean {
    if (entry.type === 'operation' && !this.debugMode) return false;
    if (entry.type !== 'debug') return true;
    if (this.debugMode) return true;
    if (!entry.namespace) return true;
    return debugFilter.isEnabled(entry.namespace);
  }

  write(entry: TaggedLogEntry): void {
    if (!this.shouldWrite(entry)) return;

    if (!this.isEnabled()) {
      if (process.env.INK_RUNNING) {
        this.pendingLogs.push(entry);
      }
      return;
    }
    if (this.pendingLogs.length > 0) {
      for (const pending of this.pendingLogs) {
        if (this.shouldWrite(pending)) {
          this.logPane!(pending);
        }
      }
      this.pendingLogs = [];
    }
    this.logPane!(entry);
  }

  registerLogPane(addLog: (entry: LogEntry) => void): void {
    this.logPane = addLog;
    if (this.pendingLogs.length > 0) {
      for (const pending of this.pendingLogs) {
        if (this.shouldWrite(pending)) {
          this.logPane(pending);
        }
      }
      this.pendingLogs = [];
    }
  }

  unregisterLogPane(addLog: (entry: LogEntry) => void): void {
    if (this.logPane !== addLog) return;
    this.logPane = null;
  }
}

class CaptainDestination implements LogDestination {
  private entries: TaggedLogEntry[] = [];
  private capturing = false;

  isEnabled(): boolean {
    return this.capturing;
  }

  startCapture(): void {
    this.entries = [];
    this.capturing = true;
  }

  stopCapture(): string[] {
    this.capturing = false;
    const logs = this.entries.filter((e) => e.type !== 'debug' && e.type !== 'html' && e.type !== 'multiline' && e.type !== 'details' && e.type !== 'operation').map((e) => `[${e.type}] ${e.content}`);
    this.entries = [];
    return logs;
  }

  write(entry: TaggedLogEntry): void {
    this.entries.push(entry);
  }
}

class Logger {
  private static instance: Logger;
  private console = new ConsoleDestination();
  private debugDestination = new DebugDestination();
  private file = new FileDestination();
  private span = new SpanDestination();
  public react = new ReactDestination();
  public captain = new CaptainDestination();
  private extra: LogDestination[] = [];
  private truncateTags: string[] = ['page_html'];

  private constructor() {}

  static getInstance(): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  setVerboseMode(enabled: boolean): void {
    this.debugDestination.setVerboseMode(enabled);
    this.console.setVerboseMode(enabled);
  }

  setDebugMode(enabled: boolean): void {
    this.react.setDebugMode(enabled);
  }

  isDebugMode(): boolean {
    return this.react.isDebugMode();
  }

  setPreserveConsoleLogs(enabled: boolean): void {
    this.console.forceEnable(enabled);
  }

  setQuietMode(enabled: boolean): void {
    this.console.setQuiet(enabled);
  }

  isVerboseMode(): boolean {
    return this.debugDestination.isEnabled();
  }

  addDestination(destination: LogDestination): void {
    if (this.extra.includes(destination)) return;
    this.extra.push(destination);
  }

  removeDestination(destination: LogDestination): void {
    this.extra = this.extra.filter((candidate) => candidate !== destination);
  }

  registerLogPane(addLog: (entry: LogEntry) => void): void {
    this.react.registerLogPane(addLog);
  }

  unregisterLogPane(addLog: (entry: LogEntry) => void): void {
    this.react.unregisterLogPane(addLog);
  }

  addTruncateTag(tagName: string): void {
    if (!this.truncateTags.includes(tagName)) {
      this.truncateTags.push(tagName);
    }
  }

  private truncateTagContent(content: string, tagName: string): string {
    const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tagRegex = new RegExp(`<${escapedTag}>([\\s\\S]*?)<\\/${escapedTag}>`, 'g');
    return content.replace(tagRegex, (_, innerContent) => {
      const trimmed = innerContent.trim();
      const totalLength = trimmed.length;
      if (totalLength <= 100) {
        return `<${tagName}>\n    ${trimmed}\n</${tagName}>`;
      }
      const truncated = trimmed.substring(0, 100);
      return `<${tagName}>\n    ${truncated}.... (${totalLength}chars total)\n</${tagName}>`;
    });
  }

  private processArgs(args: any[]): string {
    const processed = args
      .map((arg) => {
        if (typeof arg === 'object' && arg !== null) {
          try {
            return JSON.stringify(arg, null, 2);
          } catch {
            return '[Object]';
          }
        }
        return String(arg);
      })
      .join(' ');

    let result = processed;
    for (const tag of this.truncateTags) {
      result = this.truncateTagContent(result, tag);
    }
    return result;
  }

  log(type: LogType, ...args: any[]): void {
    if (type === 'debug') {
      let namespace = 'explorbot';
      let contentArgs = args;
      if (args.length > 1) {
        namespace = String(args[0]);
        contentArgs = args.slice(1);
      }
      const processedContent = this.processArgs(contentArgs);

      if (!process.env.INK_RUNNING && this.debugDestination.isEnabled()) {
        this.debugDestination.write(namespace, processedContent);
      }

      if (process.env.INK_RUNNING) {
        const entry: TaggedLogEntry = {
          type: 'debug',
          content: `${namespace}: ${processedContent}`,
          timestamp: new Date(),
          namespace,
          originalArgs: contentArgs,
        };
        this.react.write(entry);
      }
      return;
    }

    if (type === 'data') {
      const entry: TaggedLogEntry = { type, content: String(args[0]), timestamp: new Date(), originalArgs: args };
      for (const destination of this.extra) {
        if (destination.isEnabled()) destination.write(entry);
      }
      return;
    }

    const options = this.extractLogOptions(args);
    let content = this.processArgs(args);
    if (type === 'step' && args[0]?.toCode) {
      content = args[0].toCode();
    }
    const entry: TaggedLogEntry = {
      type,
      content,
      timestamp: new Date(),
      originalArgs: args,
      maxLines: options?.maxLines,
      emphasize: options?.emphasize,
    };

    if (this.file.isEnabled()) this.file.write(entry);
    if (this.span.isEnabled()) this.span.write(entry);
    if (this.captain.isEnabled()) this.captain.write(entry);
    for (const destination of this.extra) {
      if (destination.isEnabled()) destination.write(entry);
    }
    if (process.env.INK_RUNNING) {
      this.react.write(entry);
    } else if (this.console.isEnabled()) {
      this.console.write(entry);
    }
  }

  info(...args: any[]): void {
    this.log('info', ...args);
  }

  success(...args: any[]): void {
    this.log('success', ...args);
  }

  error(...args: any[]): void {
    this.log('error', ...args);
  }

  warning(...args: any[]): void {
    this.log('warning', ...args);
  }

  debug(namespace: string, ...args: any[]): void {
    this.log('debug', namespace, ...args);
  }

  substep(...args: any[]): void {
    this.log('substep', ...args);
  }

  multiline(...args: any[]): void {
    this.log('multiline', ...args);
  }

  private extractLogOptions(args: any[]): { maxLines?: number; emphasize?: boolean } | null {
    const last = args[args.length - 1];
    if (!last || typeof last !== 'object' || Array.isArray(last)) return null;
    if (!('maxLines' in last) && !('emphasize' in last)) return null;

    args.pop();
    const options: { maxLines?: number; emphasize?: boolean } = {};
    const maxLines = Number(last.maxLines);
    if (Number.isFinite(maxLines) && maxLines > 0) options.maxLines = maxLines;
    if (last.emphasize) options.emphasize = true;
    return options;
  }
}

const logger = Logger.getInstance();
let stepSpanParent: Span | null = null;

export const tag = (type: LogType) => ({
  log: (...args: any[]) => logger.log(type, ...args),
});

export const log = (...args: any[]) => logger.info(...args);
export const logSuccess = (...args: any[]) => logger.success(...args);
export const logError = (...args: any[]) => logger.error(...args);
export const logWarning = (...args: any[]) => logger.warning(...args);
export const logSubstep = (...args: any[]) => logger.substep(...args);

export const createDebug = (namespace: string) => {
  return (...args: any[]) => logger.debug(namespace, ...args);
};

export const getMethodsOfObject = (obj: any): string[] => {
  const methods: string[] = [];

  for (const key in obj) {
    if (typeof obj[key] === 'function' && key !== 'constructor') {
      methods.push(key);
    }
  }

  return methods.sort();
};

export const startLogCapture = () => logger.captain.startCapture();
export const stopLogCapture = () => logger.captain.stopCapture();
export const setVerboseMode = (enabled: boolean) => logger.setVerboseMode(enabled);
export const setPreserveConsoleLogs = (enabled: boolean) => logger.setPreserveConsoleLogs(enabled);
export const setQuietMode = (enabled: boolean) => logger.setQuietMode(enabled);
export const isVerboseMode = () => logger.isVerboseMode();
export const setDebugMode = (enabled: boolean) => logger.setDebugMode(enabled);
export const isDebugMode = () => logger.isDebugMode();

export const addDestination = (destination: LogDestination) => logger.addDestination(destination);
export const removeDestination = (destination: LogDestination) => logger.removeDestination(destination);
export const registerLogPane = (addLog: (entry: LogEntry) => void) => logger.registerLogPane(addLog);
export const unregisterLogPane = (addLog: (entry: LogEntry) => void) => logger.unregisterLogPane(addLog);
export const addTruncateTag = (tagName: string) => logger.addTruncateTag(tagName);
export const setStepSpanParent = (span: Span | null) => {
  stepSpanParent = span;
};

// Legacy alias for backward compatibility
export const setLogCallback = registerLogPane;

export const pluralize = (count: number, singular: string, plural?: string): string => {
  return count === 1 ? singular : plural || `${singular}s`;
};
