import { RuleConfig } from './Models';

export interface RuleDraft {
  deadlineThresholdHours: string;
  strictMode: boolean;
  conflictEnabled: boolean;
  fallbackOnly: boolean;
  urgentKeywords: string;
  decisionKeywords: string;
  noiseKeywords: string;
  summaryKeywords: string;
}

export interface RuleValidationResult {
  ok: boolean;
  error: string;
  rules: RuleConfig;
}

export function splitKeywords(input: string): string[] {
  const parts = input.split(/[,，\n]/);
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const part of parts) {
    const keyword = part.trim();
    if (keyword.length > 0 && !seen.has(keyword)) {
      seen.add(keyword);
      keywords.push(keyword);
    }
  }
  return keywords;
}

export function joinKeywords(keywords: string[]): string {
  return keywords.join('，');
}

export function createRuleDraft(rules: RuleConfig): RuleDraft {
  return {
    deadlineThresholdHours: rules.deadlineThresholdHours.toString(),
    strictMode: rules.strictMode,
    conflictEnabled: rules.conflictEnabled,
    fallbackOnly: rules.fallbackOnly,
    urgentKeywords: joinKeywords(rules.urgentKeywords),
    decisionKeywords: joinKeywords(rules.decisionKeywords),
    noiseKeywords: joinKeywords(rules.noiseKeywords),
    summaryKeywords: joinKeywords(rules.summaryKeywords)
  };
}

export function validateRuleDraft(draft: RuleDraft, fallback: RuleConfig): RuleValidationResult {
  const threshold = Number(draft.deadlineThresholdHours);
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 168) {
    return {
      ok: false,
      error: '截止阈值必须是 1 到 168 之间的数字',
      rules: fallback
    };
  }
  return {
    ok: true,
    error: '',
    rules: {
      deadlineThresholdHours: Math.round(threshold),
      strictMode: draft.strictMode,
      urgentKeywords: splitKeywords(draft.urgentKeywords),
      decisionKeywords: splitKeywords(draft.decisionKeywords),
      noiseKeywords: splitKeywords(draft.noiseKeywords),
      summaryKeywords: splitKeywords(draft.summaryKeywords),
      conflictEnabled: draft.conflictEnabled,
      fallbackOnly: draft.fallbackOnly
    }
  };
}
