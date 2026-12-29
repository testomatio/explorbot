import { resolve, sep } from 'node:path';
import { tool } from 'ai';
import { createBashTool } from 'bash-tool';
import dedent from 'dedent';
import { Bash, MountableFs, OverlayFs } from 'just-bash';
import { z } from 'zod';
import { tag } from '../../utils/logger.ts';
import { sliceFileContent } from '../captain/file-tools.ts';

const MAX_FINDINGS = 6000;

export async function createScoutTools(dirs: string[]) {
  const roots = [...new Set(dirs.map((dir) => resolve(dir)))].filter((dir, _, all) => !all.some((other) => dir.startsWith(`${other}${sep}`)));
  const cwd = toPosix(roots[0]);
  const fs = new MountableFs();
  for (const root of roots) fs.mount(toPosix(root), new OverlayFs({ root, mountPoint: '/' }));

  let result = '';
  let searchedOrRead = false;

  const getResult = () => result;
  const finishFromText = (text?: string) => {
    if (text && searchedOrRead) result = text.slice(0, MAX_FINDINGS);
  };

  const toolkit = await createBashTool({
    sandbox: new Bash({ fs, cwd, defenseInDepth: false }),
    destination: cwd,
    maxOutputLength: 20000,
  });

  const bashExecute = toolkit.bash.execute;
  const bash = {
    ...toolkit.bash,
    execute: async (input: { command: string }) => {
      tag('step').log(`Scout: bash ${input.command}`);
      searchedOrRead = true;
      return bashExecute?.(input);
    },
  };

  const tools: Record<string, any> = {
    bash,
    readFile: tool({
      description: dedent`
        Read one documentation file.
        Pass the path returned by a search result.
      `,
      inputSchema: z.object({
        path: z.string().describe('File path from a search result'),
        startLine: z.number().optional().describe('First line to read, 1-based. Negative values count from the end of the file'),
        endLine: z.number().optional().describe('Last line to read, 1-based and inclusive. Negative values count from the end of the file'),
        maxChars: z.number().optional().describe('Maximum characters to return, default 12000'),
      }),
      execute: async (input) => {
        tag('step').log(`Scout: read ${input.path}`);
        try {
          const content = await fs.readFile(fs.resolvePath(cwd, toPosix(input.path)));
          searchedOrRead = true;
          return { success: true, path: input.path, ...sliceFileContent(content, input) };
        } catch (error) {
          return { success: false, message: (error as Error).message };
        }
      },
    }),
  };

  return { tools, getResult, finishFromText };
}

function toPosix(path: string): string {
  return path.split('\\').join('/');
}
