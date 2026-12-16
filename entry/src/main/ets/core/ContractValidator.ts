import { RawMessage, SampleBatch, ValidationResult } from './Models';

const REQUIRED_MESSAGE_FIELDS: Array<keyof RawMessage> = [
  'id',
  'source',
  'sender',
  'sentAt',
  'content',
  'itemKey'
];

function isNonEmptyString(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidDateText(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

export function validateRawMessage(message: RawMessage, index: number): string[] {
  const errors: string[] = [];
  for (const field of REQUIRED_MESSAGE_FIELDS) {
    if (!isNonEmptyString(message[field])) {
      errors.push(`messages[${index}].${field} must be a non-empty string`);
    }
  }
  if (isNonEmptyString(message.sentAt) && !isValidDateText(message.sentAt)) {
    errors.push(`messages[${index}].sentAt must be a valid date string`);
  }
  return errors;
}

export function validateSampleBatch(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (input === null || typeof input !== 'object') {
    return { valid: false, errors: ['sample batch must be an object'] };
  }

  const batch = input as SampleBatch;
  if (!isNonEmptyString(batch.referenceTime) || !isValidDateText(batch.referenceTime)) {
    errors.push('referenceTime must be a valid date string');
  }
  if (!Array.isArray(batch.messages)) {
    return { valid: false, errors: errors.concat(['messages must be an array']) };
  }
  if (batch.messages.length < 15 || batch.messages.length > 20) {
    errors.push(`messages length must be between 15 and 20, got ${batch.messages.length}`);
  }

  const ids = new Set<string>();
  batch.messages.forEach((message: RawMessage, index: number) => {
    errors.push(...validateRawMessage(message, index));
    if (isNonEmptyString(message.id)) {
      if (ids.has(message.id)) {
        errors.push(`duplicate message id: ${message.id}`);
      }
      ids.add(message.id);
    }
  });

  return { valid: errors.length === 0, errors };
}

export function countDuplicatePairs(messages: RawMessage[]): number {
  let duplicates = 0;
  for (let left = 0; left < messages.length; left += 1) {
    for (let right = left + 1; right < messages.length; right += 1) {
      if (messages[left].itemKey === messages[right].itemKey &&
        messages[left].content.trim() === messages[right].content.trim()) {
        duplicates += 1;
      }
    }
  }
  return duplicates;
}

export function countRepeatedItemKeys(messages: RawMessage[]): number {
  const counts = new Map<string, number>();
  for (const message of messages) {
    counts.set(message.itemKey, (counts.get(message.itemKey) ?? 0) + 1);
  }
  let repeated = 0;
  counts.forEach((count: number) => {
    if (count > 1) {
      repeated += 1;
    }
  });
  return repeated;
}
