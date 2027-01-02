import { spawnSync } from 'node:child_process';
import { tool } from 'ai';
import { createBashTool } from 'bash-tool';
import { Bash } from 'just-bash';
import { z } from 'zod';
import { tag } from '../utils/logger.ts';
import type { ReadCaptainFileInput, ReadCaptainFileResult } from './captain/file-tools.ts';

let cachedScanner: 'rg' | 'grep' | null = null;

export async function createSandbox(options: SandboxOptions) {
  const scanner = detectScanner(options.label);

  let result = '';
  let searchedOrRead = false;

  const getResult = () => result;
  const finishFromText = (text?: string) => {
    if (text && searchedOrRead) result = text.slice(0, options.maxResult);
  };

  const toolkit = await createBashTool({
    sandbox: new Bash({ cwd: '/', defenseInDepth: false }),
    destination: '/',
    files: options.files,
    maxFiles: 0,
    maxOutputLength: 20000,
  });

  const bashExecute = toolkit.bash.execute;
  const bash = {
    ...toolkit.bash,
    execute: async (input: { command: string }) => {
      tag('step').log(`${options.label}: bash ${input.command}`);
      searchedOrRead = true;
      return bashExecute?.(input);
    },
  };

  const tools: Record<string, any> = {
    bash,
    readFile: tool({
      description: options.readFileDescription,
      inputSchema: z.object({
        path: z.string().describe('File path from a search result'),
        startLine: z.number().optional().describe('First line to read, 1-based. Negative values count from the end of the file'),
        endLine: z.number().optional().describe('Last line to read, 1-based and inclusive. Negative values count from the end of the file'),
        maxChars: z.number().optional().describe('Maximum characters to return, default 12000'),
      }),
      execute: async (input) => {
        tag('step').log(`${options.label}: read ${input.path}`);
        const output = options.readFile(input);
        if (output.success) searchedOrRead = true;
        return output;
      },
    }),
  };

  return { tools, scanner, getResult, finishFromText };
}

function detectScanner(label: string): 'rg' | 'grep' {
  if (cachedScanner) return cachedScanner;
  if (binaryRuns('rg')) {
    cachedScanner = 'rg';
    return cachedScanner;
  }
  if (binaryRuns('grep')) {
    cachedScanner = 'grep';
    return cachedScanner;
  }
  throw new Error(`${label} requires ripgrep or grep on PATH — neither was found`);
}

function binaryRuns(binary: 'rg' | 'grep'): boolean {
  return spawnSync(binary, ['--version'], { stdio: 'ignore' }).status === 0;
}

export interface SandboxOptions {
  label: string;
  files: Record<string, string>;
  maxResult: number;
  readFileDescription: string;
  readFile: (input: ReadCaptainFileInput) => ReadCaptainFileResult;
}
