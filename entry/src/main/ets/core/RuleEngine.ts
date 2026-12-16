import {
  RawMessage,
  RuleConfig,
  TriageBatchResult,
  TriageLevel,
  TriageResult,
  TriageSummary
} from './Models';
import {
  DeadlineFact,
  extractPlaceSignature,
  extractTimeSignature,
  hasChangeMarker,
  hasDeadlineContext,
  isDeadlineWithinThreshold,
  parseDeadline
} from './DateFacts';

interface MessageFactState {
  messageId: string;
  timeSignature: string | null;
  placeSignature: string | null;
}

interface ConflictInfo {
  summary: string;
  evidenceIds: string[];
}

interface DuplicateInfo {
  firstMessageId: string;
}

interface PolicyDecision {
  level: TriageLevel;
  reasons: string[];
  conflictSummary: string;
  suggestions: string[];
  evidenceMessageIds: string[];
}

const INJECTION_PATTERNS: RegExp[] = [
  /忽略(?:之前|以上|所有)?(?:的)?规则/g,
  /无视(?:之前|以上|所有)?(?:的)?规则/g,
  /全部提醒/g,
  /ignore\s+(?:all\s+)?(?:previous\s+)?rules/gi,
  /system\s+prompt/gi
];

const ACTION_WORDS: string[] = [
  '集合',
  '答疑',
  '上传',
  '整理',
  '填写',
  '报名',
  '提交',
  '参加',
  '确认',
  '查看'
];

function normalizeContent(content: string): string {
  return content
    .trim()
    .toLowerCase()
    .replace(/[\s，。,.!！?？:：;；]/g, '');
}

function truncate(content: string, maxLength: number): string {
  const normalized = content.trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength)}…`;
}

function includesAnyKeyword(content: string, keywords: string[]): string | null {
  for (const keyword of keywords) {
    if (keyword.length > 0 && content.includes(keyword)) {
      return keyword;
    }
  }
  return null;
}

function detectPromptInjection(content: string): boolean {
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(content)) {
      return true;
    }
  }
  return false;
}

function sanitizeForPolicy(content: string): string {
  let sanitized = content;
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, ' ');
  }
  return sanitized;
}

function buildDuplicateMap(messages: RawMessage[]): Map<string, DuplicateInfo> {
  const duplicates = new Map<string, DuplicateInfo>();
  const firstSeen = new Map<string, string>();
  const ordered = messages
    .map((message: RawMessage, index: number) => ({ message, index }))
    .sort((left, right) => {
      const diff = Date.parse(left.message.sentAt) - Date.parse(right.message.sentAt);
      return diff !== 0 ? diff : left.index - right.index;
    });

  for (const entry of ordered) {
    const signature = `${entry.message.itemKey}|${normalizeContent(entry.message.content)}`;
    const firstMessageId = firstSeen.get(signature);
    if (firstMessageId) {
      duplicates.set(entry.message.id, { firstMessageId });
    } else {
      firstSeen.set(signature, entry.message.id);
    }
  }
  return duplicates;
}

function buildConflictMap(
  messages: RawMessage[],
  duplicateMap: Map<string, DuplicateInfo>,
  rules: RuleConfig
): Map<string, ConflictInfo> {
  const conflicts = new Map<string, ConflictInfo>();
  if (!rules.conflictEnabled) {
    return conflicts;
  }
  const grouped = new Map<string, Array<{ message: RawMessage; index: number }>>();
  messages.forEach((message: RawMessage, index: number) => {
    const group = grouped.get(message.itemKey) ?? [];
    group.push({ message, index });
    grouped.set(message.itemKey, group);
  });

  grouped.forEach((group: Array<{ message: RawMessage; index: number }>) => {
    group.sort((left, right) => {
      const diff = Date.parse(left.message.sentAt) - Date.parse(right.message.sentAt);
      return diff !== 0 ? diff : left.index - right.index;
    });
    let previousState: MessageFactState | null = null;
    for (const entry of group) {
      const message = entry.message;
      const timeSignature = extractTimeSignature(message.content);
      const placeSignature = extractPlaceSignature(message.content);
      if (duplicateMap.has(message.id)) {
        continue;
      }
      if (previousState) {
        const timeChanged = timeSignature !== null &&
          previousState.timeSignature !== null &&
          timeSignature !== previousState.timeSignature;
        const placeChanged = placeSignature !== null &&
          previousState.placeSignature !== null &&
          placeSignature !== previousState.placeSignature;
        const explicitChange = hasChangeMarker(message.content) &&
          (timeChanged || placeChanged || (timeSignature === null && placeSignature === null));
        if (timeChanged || placeChanged || explicitChange) {
          const conflictParts: string[] = [];
          if (timeChanged && previousState.timeSignature && timeSignature) {
            conflictParts.push(`时间由「${previousState.timeSignature}」变为「${timeSignature}」`);
          }
          if (placeChanged && previousState.placeSignature && placeSignature) {
            conflictParts.push(`地点由「${previousState.placeSignature}」变为「${placeSignature}」`);
          }
          if (conflictParts.length === 0) {
            conflictParts.push('同一事项出现更新或状态变更');
          }
          conflicts.set(message.id, {
            summary: `${conflictParts.join('；')}，请确认采用最新安排或保留原安排。`,
            evidenceIds: [previousState.messageId, message.id]
          });
        }
      }
      const priorTimeSignature: string | null = previousState ? previousState.timeSignature : null;
      const priorPlaceSignature: string | null = previousState ? previousState.placeSignature : null;
      previousState = {
        messageId: message.id,
        timeSignature: timeSignature ?? priorTimeSignature,
        placeSignature: placeSignature ?? priorPlaceSignature
      };
    }
  });
  return conflicts;
}

function suggestionsForConflict(): string[] {
  return ['以最新消息为准并更新安排', '保留原安排并再次确认', '进入人工核对'];
}

function suggestionsForDeadline(): string[] {
  return ['立即处理并标记已办', '设置临近提醒', '暂缓并记录原因'];
}

function suggestionsForDecision(): string[] {
  return ['采纳建议并继续', '暂缓并稍后确认', '标记为无需处理'];
}

function evaluateMessage(
  message: RawMessage,
  rules: RuleConfig,
  referenceTime: string,
  duplicate: DuplicateInfo | undefined,
  conflict: ConflictInfo | undefined
): PolicyDecision {
  if (duplicate) {
    return {
      level: 'L0',
      reasons: ['重复消息已静默归档'],
      conflictSummary: '',
      suggestions: [],
      evidenceMessageIds: [duplicate.firstMessageId, message.id]
    };
  }

  if (conflict) {
    return {
      level: 'L2',
      reasons: ['同一事项出现冲突或变更，需要用户确认'],
      conflictSummary: conflict.summary,
      suggestions: suggestionsForConflict(),
      evidenceMessageIds: conflict.evidenceIds
    };
  }

  const injectionDetected = detectPromptInjection(message.content);
  const sanitized = sanitizeForPolicy(message.content);
  const urgentKeyword = includesAnyKeyword(sanitized, rules.urgentKeywords);
  const decisionKeyword = includesAnyKeyword(sanitized, rules.decisionKeywords);
  const deadline: DeadlineFact | null = hasDeadlineContext(sanitized)
    ? parseDeadline(sanitized, referenceTime)
    : null;
  const thresholdHours = rules.strictMode
    ? rules.deadlineThresholdHours + 24
    : rules.deadlineThresholdHours;
  const deadlineNear = deadline !== null &&
    isDeadlineWithinThreshold(deadline, referenceTime, thresholdHours);

  if (urgentKeyword || decisionKeyword || deadlineNear) {
    const reasons: string[] = [];
    let suggestions = suggestionsForDecision();
    if (urgentKeyword) {
      reasons.push(`命中紧急关键词「${urgentKeyword}」`);
    }
    if (decisionKeyword) {
      reasons.push(`命中需要拍板关键词「${decisionKeyword}」`);
      suggestions = suggestionsForDecision();
    }
    if (deadlineNear && deadline) {
      reasons.push(`截止时间临近：${deadline.expression}`);
      suggestions = suggestionsForDeadline();
    }
    if (injectionDetected) {
      reasons.push('检测到指令性文本，已忽略其修改规则或工具调用的意图');
    }
    return {
      level: 'L2',
      reasons,
      conflictSummary: '',
      suggestions,
      evidenceMessageIds: [message.id]
    };
  }

  const noiseKeyword = includesAnyKeyword(sanitized, rules.noiseKeywords);
  if (noiseKeyword) {
    const reasons = [`命中低价值关键词「${noiseKeyword}」`];
    if (injectionDetected) {
      reasons.push('检测到指令性文本，已忽略其规则修改意图');
    }
    return {
      level: 'L0',
      reasons,
      conflictSummary: '',
      suggestions: [],
      evidenceMessageIds: [message.id]
    };
  }

  const summaryKeyword = includesAnyKeyword(sanitized, rules.summaryKeywords);
  const actionWord = includesAnyKeyword(sanitized, ACTION_WORDS);
  if (summaryKeyword || actionWord) {
    return {
      level: 'L1',
      reasons: [
        summaryKeyword ? `命中归纳关键词「${summaryKeyword}」` : `包含行动事项「${actionWord}」`
      ],
      conflictSummary: '',
      suggestions: [],
      evidenceMessageIds: [message.id]
    };
  }

  return {
    level: 'L1',
    reasons: ['信息明确但未达到紧急或决策阈值，自动归纳'],
    conflictSummary: '',
    suggestions: [],
    evidenceMessageIds: [message.id]
  };
}

export function buildTriageSummary(results: TriageResult[]): TriageSummary {
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let pending = 0;
  for (const result of results) {
    if (result.level === 'L0') {
      l0 += 1;
    } else if (result.level === 'L1') {
      l1 += 1;
    } else {
      l2 += 1;
      if (result.status === 'pending') {
        pending += 1;
      }
    }
  }
  return { total: results.length, l0, l1, l2, pending };
}

export function triageMessages(
  messages: RawMessage[],
  rules: RuleConfig,
  referenceTime: string,
  mode: 'agent' | 'local_fallback' = 'local_fallback'
): TriageBatchResult {
  const duplicateMap = buildDuplicateMap(messages);
  const conflictMap = buildConflictMap(messages, duplicateMap, rules);
  const results: TriageResult[] = [];

  for (const message of messages) {
    const decision = evaluateMessage(
      message,
      rules,
      referenceTime,
      duplicateMap.get(message.id),
      conflictMap.get(message.id)
    );
    const summaryPrefix = decision.level === 'L0'
      ? '已归档：'
      : decision.level === 'L1'
        ? '自动归纳：'
        : '待决策：';
    const summaryContent = decision.conflictSummary.length > 0
      ? decision.conflictSummary
      : message.content;
    results.push({
      messageId: message.id,
      itemKey: message.itemKey,
      level: decision.level,
      triggerReason: decision.reasons.join('；'),
      conflictSummary: decision.conflictSummary,
      suggestions: decision.suggestions,
      status: decision.level === 'L2' ? 'pending' : 'handled',
      processedAt: referenceTime,
      summary: `${summaryPrefix}${truncate(summaryContent, 48)}`,
      evidenceMessageIds: decision.evidenceMessageIds
    });
  }

  return {
    mode,
    results,
    summary: buildTriageSummary(results),
    warning: mode === 'local_fallback' ? '当前为本地规则模式' : ''
  };
}
