import { DecisionStatus, RawMessage, TriageLevel, TriageResult } from './Models';

export type ResultFilter = 'ALL' | TriageLevel;

export function filterResults(results: TriageResult[], filter: ResultFilter): TriageResult[] {
  if (filter === 'ALL') {
    return [...results];
  }
  return results.filter((result: TriageResult) => result.level === filter);
}

export function getPendingResults(results: TriageResult[]): TriageResult[] {
  return results.filter((result: TriageResult) => {
    return result.level === 'L2' && result.status === 'pending';
  });
}

export function applyDecision(
  results: TriageResult[],
  messageId: string,
  status: DecisionStatus
): TriageResult[] {
  return results.map((result: TriageResult) => {
    if (result.messageId !== messageId || result.level !== 'L2') {
      return { ...result };
    }
    return {
      ...result,
      status
    };
  });
}

export function preserveDecisionStatuses(
  previousResults: TriageResult[],
  nextResults: TriageResult[]
): TriageResult[] {
  const previousById = new Map<string, TriageResult>();
  for (const result of previousResults) {
    previousById.set(result.messageId, result);
  }
  return nextResults.map((next: TriageResult) => {
    const previous = previousById.get(next.messageId);
    if (previous &&
      previous.level === 'L2' &&
      next.level === 'L2' &&
      previous.status !== 'pending' &&
      previous.triggerReason === next.triggerReason &&
      previous.conflictSummary === next.conflictSummary) {
      return {
        ...next,
        status: previous.status
      };
    }
    return { ...next };
  });
}

export function findMessageById(messages: RawMessage[], messageId: string): RawMessage | undefined {
  return messages.find((message: RawMessage) => message.id === messageId);
}

export function levelLabel(level: TriageLevel): string {
  if (level === 'L0') {
    return 'L0 静默归档';
  }
  if (level === 'L1') {
    return 'L1 自动归纳';
  }
  return 'L2 紧急/需拍板';
}

export function statusLabel(status: DecisionStatus): string {
  if (status === 'pending') {
    return '待决策';
  }
  if (status === 'adopted') {
    return '已采纳';
  }
  if (status === 'deferred') {
    return '已暂缓';
  }
  return '已处理';
}

export function resultRenderKey(result: TriageResult): string {
  return [
    result.messageId,
    result.level,
    result.status,
    result.triggerReason,
    result.summary,
    result.conflictSummary,
    result.suggestions.join('~'),
    result.evidenceMessageIds.join('~')
  ].join('|');
}
