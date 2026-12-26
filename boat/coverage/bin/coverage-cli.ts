#!/usr/bin/env bun
import { createCoverageCommands } from '../src/cli.ts';

createCoverageCommands('coverage').parse();
