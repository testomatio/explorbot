import type { ExplorBot } from '../explorbot.js';
import { AddRuleCommand } from './add-rule-command.js';
import type { BaseCommand } from './base-command.js';
import { CleanCommand } from './clean-command.js';
import { CompactCommand } from './compact-command.js';
import { ConfigCommand } from './config-command.js';
import { ContextAriaCommand } from './context-aria-command.js';
import { ContextCommand } from './context-command.js';
import { ContextDataCommand } from './context-data-command.js';
import { ContextExperienceCommand } from './context-experience-command.js';
import { ContextHtmlCommand } from './context-html-command.js';
import { ContextKnowledgeCommand } from './context-knowledge-command.js';
import { DebugCommand } from './debug-command.js';
import { DiffCommand } from './diff-command.js';
import { DrillCommand } from './drill-command.js';
import { ExitCommand } from './exit-command.js';
import { ExperienceCommand } from './experience-command.js';
import { ExploreCommand } from './explore-command.js';
import { FreesailCommand } from './freesail-command.js';
import { HelpCommand } from './help-command.js';
import { KnowsCommand } from './knows-command.js';
import { LearnCommand } from './learn-command.js';
import { NavigateCommand } from './navigate-command.js';
import { PathCommand } from './path-command.js';
import { PlanClearCommand } from './plan-clear-command.js';
import { PlanCommand } from './plan-command.js';
import { PlanEditCommand } from './plan-edit-command.js';
import { PlanLoadCommand } from './plan-load-command.js';
import { PlanReloadCommand } from './plan-reload-command.js';
import { PlanSaveCommand } from './plan-save-command.js';
import { PlansCommand } from './plans-command.js';
import { RecommendedModelsCommand } from './recommended-models-command.js';
import { SkillsCommand } from './skills-command.js';
import { RerunCommand } from './rerun-command.js';
import { ResearchCommand } from './research-command.js';
import { RunsCommand } from './runs-command.js';
import { StartCommand } from './start-command.js';
import { StatusCommand } from './status-command.tsx';
import { TestCommand } from './test-command.js';

export { BaseCommand } from './base-command.js';

type CommandClass = new (explorBot: ExplorBot) => BaseCommand;

const commandClasses: CommandClass[] = [
  HelpCommand,
  StartCommand,
  ExploreCommand,
  FreesailCommand,
  DrillCommand,
  CleanCommand,
  ResearchCommand,
  PlanCommand,
  DiffCommand,
  PlanSaveCommand,
  PlanLoadCommand,
  PlansCommand,
  PlanReloadCommand,
  PlanClearCommand,
  PlanEditCommand,
  NavigateCommand,
  PathCommand,
  LearnCommand,
  KnowsCommand,
  ExperienceCommand,
  CompactCommand,
  AddRuleCommand,
  ContextCommand,
  ContextAriaCommand,
  ContextHtmlCommand,
  ContextKnowledgeCommand,
  ContextExperienceCommand,
  ContextDataCommand,
  TestCommand,
  RunsCommand,
  RerunCommand,
  StatusCommand,
  ConfigCommand,
  RecommendedModelsCommand,
  SkillsCommand,
  DebugCommand,
  ExitCommand,
];

export function createCommands(explorBot: ExplorBot): BaseCommand[] {
  return commandClasses.map((Cmd) => new Cmd(explorBot));
}
