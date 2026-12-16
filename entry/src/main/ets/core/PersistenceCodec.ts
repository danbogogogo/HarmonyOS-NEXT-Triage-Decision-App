import {
  DecisionStatus,
  RawMessage,
  RuleConfig,
  TriageLevel,
  TriageResult
} from './Models';
import { validateMessageList } from './ContractValidator';

export const APP_STATE_STORE_NAME = 'triage_agent_state';
export const APP_STATE_RESULTS_KEY = 'resultsJson';

export interface PersistedState {
  rules: RuleConfig;
  messages: RawMessage[];
  results: TriageResult[];
  referenceTime: string;
  llmEndpoint: string;
  llmModel: string;
}

export interface PersistedSnapshot {
  rulesJson: string;
  messagesJson: string;
  resultsJson: string;
  referenceTime: string;
  llmEndpoint: string;
  llmModel: string;
}

export interface PersistedLoadResult {
  ok: boolean;
  hasData: boolean;
  error: string;
  state: PersistedState;
}

const LEVELS: TriageLevel[] = ['L0', 'L1', 'L2'];
const STATUSES: DecisionStatus[] = ['pending', 'adopted', 'deferred', 'handled'];

function emptyState(fallbackRules: RuleConfig): PersistedState {
  return {
    rules: fallbackRules,
    messages: [],
    results: [],
    referenceTime: '2026-12-16T09:00:00+08:00',
    llmEndpoint: '',
    llmModel: ''
  };
}

function invalidResult(
  fallbackRules: RuleConfig,
  hasData: boolean,
  error: string
): PersistedLoadResult {
  return {
    ok: false,
    hasData,
    error,
    state: emptyState(fallbackRules)
  };
}

function isStringArray(value: Object | undefined): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  for (const item of value as Object[]) {
    if (typeof item !== 'string') {
      return false;
    }
  }
  return true;
}

function parseRuleConfig(value: Object | null, fallbackRules: RuleConfig): RuleConfig | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, Object>;
  const threshold = record.deadlineThresholdHours;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) ||
    threshold < 1 || threshold > 168) {
    return null;
  }
  if (typeof record.strictMode !== 'boolean' ||
    typeof record.conflictEnabled !== 'boolean' ||
    typeof record.fallbackOnly !== 'boolean') {
    return null;
  }
  if (!isStringArray(record.urgentKeywords) ||
    !isStringArray(record.decisionKeywords) ||
    !isStringArray(record.noiseKeywords) ||
    !isStringArray(record.summaryKeywords)) {
    return null;
  }
  return {
    deadlineThresholdHours: Math.round(threshold),
    strictMode: record.strictMode,
    urgentKeywords: [...(record.urgentKeywords as string[])],
    decisionKeywords: [...(record.decisionKeywords as string[])],
    noiseKeywords: [...(record.noiseKeywords as string[])],
    summaryKeywords: [...(record.summaryKeywords as string[])],
    conflictEnabled: record.conflictEnabled,
    fallbackOnly: record.fallbackOnly
  };
}

function parseResult(value: Object): TriageResult | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, Object>;
  const level = record.level;
  const status = record.status;
  if (typeof record.messageId !== 'string' ||
    typeof record.itemKey !== 'string' ||
    typeof record.triggerReason !== 'string' ||
    typeof record.conflictSummary !== 'string' ||
    typeof record.summary !== 'string' ||
    typeof record.processedAt !== 'string' ||
    typeof level !== 'string' ||
    typeof status !== 'string' ||
    !LEVELS.includes(level as TriageLevel) ||
    !STATUSES.includes(status as DecisionStatus) ||
    !isStringArray(record.suggestions) ||
    !isStringArray(record.evidenceMessageIds)) {
    return null;
  }
  return {
    messageId: record.messageId,
    itemKey: record.itemKey,
    level: level as TriageLevel,
    triggerReason: record.triggerReason,
    conflictSummary: record.conflictSummary,
    suggestions: [...(record.suggestions as string[])],
    status: status as DecisionStatus,
    processedAt: record.processedAt,
    summary: record.summary,
    evidenceMessageIds: [...(record.evidenceMessageIds as string[])]
  };
}

export function buildPersistedSnapshot(state: PersistedState): PersistedSnapshot {
  return {
    rulesJson: JSON.stringify(state.rules),
    messagesJson: JSON.stringify(state.messages),
    resultsJson: JSON.stringify(state.results),
    referenceTime: state.referenceTime,
    llmEndpoint: state.llmEndpoint,
    llmModel: state.llmModel
  };
}

export function parsePersistedSnapshot(
  snapshot: PersistedSnapshot,
  fallbackRules: RuleConfig
): PersistedLoadResult {
  const hasData = snapshot.rulesJson.length > 0 ||
    snapshot.messagesJson.length > 0 ||
    snapshot.resultsJson.length > 0;
  if (!hasData) {
    return invalidResult(fallbackRules, false, '');
  }
  if (Number.isNaN(Date.parse(snapshot.referenceTime))) {
    return invalidResult(fallbackRules, true, '本地参考时间无效');
  }

  let rulesObject: Object | null = null;
  let messagesObject: Object | null = null;
  let resultsObject: Object | null = null;
  try {
    rulesObject = JSON.parse(snapshot.rulesJson) as Object | null;
    messagesObject = JSON.parse(snapshot.messagesJson) as Object | null;
    resultsObject = JSON.parse(snapshot.resultsJson) as Object | null;
  } catch (error) {
    return invalidResult(fallbackRules, true, '本地数据 JSON 损坏');
  }

  const rules = parseRuleConfig(rulesObject, fallbackRules);
  if (!rules) {
    return invalidResult(fallbackRules, true, '本地规则配置无效');
  }
  if (!Array.isArray(messagesObject)) {
    return invalidResult(fallbackRules, true, '本地消息列表无效');
  }
  const messages = messagesObject as RawMessage[];
  const messageValidation = validateMessageList(messages, 0, 200);
  if (!messageValidation.valid) {
    return invalidResult(fallbackRules, true, `本地消息无效：${messageValidation.errors[0]}`);
  }
  if (!Array.isArray(resultsObject)) {
    return invalidResult(fallbackRules, true, '本地分诊结果无效');
  }
  const results: TriageResult[] = [];
  const messageIds = new Set<string>();
  for (const message of messages) {
    messageIds.add(message.id);
  }
  for (const item of resultsObject as Object[]) {
    const result = parseResult(item);
    if (!result) {
      return invalidResult(fallbackRules, true, '本地分诊结果字段无效');
    }
    if (!messageIds.has(result.messageId)) {
      return invalidResult(fallbackRules, true, '分诊结果引用了不存在的消息');
    }
    results.push(result);
  }

  return {
    ok: true,
    hasData: true,
    error: '',
    state: {
      rules,
      messages,
      results,
      referenceTime: snapshot.referenceTime,
      llmEndpoint: snapshot.llmEndpoint,
      llmModel: snapshot.llmModel
    }
  };
}
