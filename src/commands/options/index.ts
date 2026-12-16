import { AuthOption } from './auth-option.js';
import { DecisionModelOption } from './decision-model-option.js';
import { EngineEndpointOption, EngineOption } from './engine-option.js';
import { KnowledgeOption } from './knowledge-option.js';
import { ReporterOption } from './reporter-option.js';
import { WsOption } from './ws-option.js';

export { BaseOption } from './base-option.js';

export const authOption = new AuthOption();
export const decisionModelOption = new DecisionModelOption();
export const engineEndpointOption = new EngineEndpointOption();
export const engineOption = new EngineOption();
export const knowledgeOption = new KnowledgeOption();
export const reporterOption = new ReporterOption();
export const wsOption = new WsOption();
