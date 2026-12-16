import { TriageResult } from './Models';
import { getPendingResults } from './DecisionStore';

export interface CardPayload {
  pendingCount: string;
  latestTitle: string;
  latestSummary: string;
}

export interface ReminderPayload {
  shouldNotify: boolean;
  notificationId: number;
  title: string;
  text: string;
  card: CardPayload;
}

export const TRIAGE_NOTIFICATION_ID = 20261216;

function truncateText(input: string, maxLength: number): string {
  const text = input.trim().replace(/\s+/g, ' ');
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}…`;
}

export function buildSystemPayload(results: TriageResult[]): ReminderPayload {
  const pending = getPendingResults(results);
  if (pending.length === 0) {
    return {
      shouldNotify: false,
      notificationId: TRIAGE_NOTIFICATION_ID,
      title: '待决策已清空',
      text: '当前没有需要拍板的事项',
      card: {
        pendingCount: '0',
        latestTitle: '暂无待决策',
        latestSummary: 'L0/L1 已自动处理'
      }
    };
  }

  const latest = pending[0];
  const reason = latest.conflictSummary.length > 0
    ? latest.conflictSummary
    : latest.triggerReason;
  const title = `发现 ${pending.length} 条待决策事项`;
  const text = `${latest.itemKey}：${truncateText(reason, 72)}`;
  return {
    shouldNotify: true,
    notificationId: TRIAGE_NOTIFICATION_ID,
    title,
    text,
    card: {
      pendingCount: pending.length.toString(),
      latestTitle: `${truncateText(latest.itemKey, 16)} · L2`,
      latestSummary: truncateText(reason, 38)
    }
  };
}
