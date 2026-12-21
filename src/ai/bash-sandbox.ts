import { type CreateBashToolOptions, createBashTool } from 'bash-tool';
import { Bash } from 'just-bash';

export async function createSandboxedBashTool(options: CreateBashToolOptions) {
  const sandbox = new Bash({ cwd: options.destination, defenseInDepth: false });
  return createBashTool({ ...options, sandbox });
}
