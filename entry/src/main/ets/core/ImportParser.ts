import { RawMessage } from './Models';
import { validateMessageList } from './ContractValidator';

export interface ImportParseResult {
  ok: boolean;
  messages: RawMessage[];
  referenceTime: string;
  error: string;
}

const MAX_MESSAGE_LENGTH = 500;
const MAX_IMPORT_COUNT = 200;

function failure(referenceTime: string, error: string): ImportParseResult {
  return {
    ok: false,
    messages: [],
    referenceTime,
    error
  };
}

export function deriveItemKey(content: string, index: number): string {
  const colonParts = content.split(/[：:]/);
  if (colonParts.length > 1) {
    const candidate = colonParts[0].trim();
    if (candidate.length >= 2 && candidate.length <= 12) {
      return candidate;
    }
  }
  const cleaned = content.replace(/[\s，。,.!！?？:：;；]/g, '');
  if (cleaned.length > 0) {
    return cleaned.slice(0, 10);
  }
  return `事项${index + 1}`;
}

export function parsePastedMessages(
  text: string,
  referenceTime: string,
  prefix: string = 'paste'
): ImportParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((line: string) => line.trim())
    .filter((line: string) => line.length > 0);
  if (lines.length === 0) {
    return failure(referenceTime, '请输入至少一条消息，每行一条');
  }
  if (lines.length > MAX_IMPORT_COUNT) {
    return failure(referenceTime, `一次最多导入 ${MAX_IMPORT_COUNT} 条消息`);
  }
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].length > MAX_MESSAGE_LENGTH) {
      return failure(referenceTime, `第 ${index + 1} 条消息超过 ${MAX_MESSAGE_LENGTH} 字`);
    }
  }

  const messages: RawMessage[] = lines.map((line: string, index: number) => {
    return {
      id: `${prefix}_${(index + 1).toString().padStart(3, '0')}`,
      source: '手动粘贴',
      sender: '用户',
      sentAt: referenceTime,
      content: line,
      itemKey: deriveItemKey(line, index)
    };
  });
  const validation = validateMessageList(messages, 1, MAX_IMPORT_COUNT);
  if (!validation.valid) {
    return failure(referenceTime, validation.errors.join('；'));
  }
  return {
    ok: true,
    messages,
    referenceTime,
    error: ''
  };
}

export function parseImportedJson(
  text: string,
  fallbackReferenceTime: string
): ImportParseResult {
  if (text.trim().length === 0) {
    return failure(fallbackReferenceTime, '请粘贴 JSON 消息数组或样例批次');
  }
  let parsed: Object | null = null;
  try {
    const raw: Object | null = JSON.parse(text) as Object | null;
    parsed = raw;
  } catch (error) {
    return failure(fallbackReferenceTime, 'JSON 解析失败，请检查括号、引号和逗号');
  }
  if (parsed === null) {
    return failure(fallbackReferenceTime, 'JSON 内容不能为空');
  }

  let messages: RawMessage[] = [];
  let referenceTime = fallbackReferenceTime;
  if (Array.isArray(parsed)) {
    messages = parsed as RawMessage[];
  } else {
    const batch = parsed as Record<string, Object>;
    if (!Array.isArray(batch.messages)) {
      return failure(fallbackReferenceTime, 'JSON 必须是消息数组，或包含 messages 数组的批次对象');
    }
    messages = batch.messages as RawMessage[];
    if (typeof batch.referenceTime === 'string' && batch.referenceTime.length > 0) {
      referenceTime = batch.referenceTime;
    }
  }

  const validation = validateMessageList(messages, 1, MAX_IMPORT_COUNT);
  if (!validation.valid) {
    return failure(fallbackReferenceTime, validation.errors.join('；'));
  }
  return {
    ok: true,
    messages,
    referenceTime,
    error: ''
  };
}
