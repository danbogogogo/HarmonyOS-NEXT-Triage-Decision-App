export type TriageLevel = 'L0' | 'L1' | 'L2';

export type DecisionStatus = 'pending' | 'adopted' | 'deferred' | 'handled';

export interface RawMessage {
  id: string;
  source: string;
  sender: string;
  sentAt: string;
  content: string;
  itemKey: string;
}

export interface TriageResult {
  messageId: string;
  itemKey: string;
  level: TriageLevel;
  triggerReason: string;
  conflictSummary: string;
  suggestions: string[];
  status: DecisionStatus;
  processedAt: string;
  summary: string;
  evidenceMessageIds: string[];
}

export interface RuleConfig {
  deadlineThresholdHours: number;
  strictMode: boolean;
  urgentKeywords: string[];
  decisionKeywords: string[];
  noiseKeywords: string[];
  summaryKeywords: string[];
  conflictEnabled: boolean;
  fallbackOnly: boolean;
}

export interface SampleBatch {
  referenceTime: string;
  messages: RawMessage[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface TriageSummary {
  total: number;
  l0: number;
  l1: number;
  l2: number;
  pending: number;
}

export interface TriageBatchResult {
  mode: 'agent' | 'local_fallback';
  results: TriageResult[];
  summary: TriageSummary;
  warning: string;
}
