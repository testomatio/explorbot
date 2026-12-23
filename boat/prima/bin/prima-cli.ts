#!/usr/bin/env bun
import { authOption, decisionModelOption, engineEndpointOption, engineOption, knowledgeOption } from '../../../src/commands/options/index.ts';
import { createPrimaCommands } from '../src/cli.ts';
import { PrimaHelp } from '../src/help.ts';

const program = createPrimaCommands(new PrimaHelp().name);
knowledgeOption.register(program);
authOption.register(program);
decisionModelOption.register(program);
engineOption.register(program);
engineEndpointOption.register(program);
program.parse();
