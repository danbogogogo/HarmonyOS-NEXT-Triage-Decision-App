export const FORM_STORE_NAME = 'triage_form_store';
export const FORM_IDS_KEY = 'form_ids';

export function parseFormIds(raw: string): string[] {
  try {
    const parsed: Object | null = JSON.parse(raw) as Object | null;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const ids: string[] = [];
    for (const item of parsed as Object[]) {
      if (typeof item === 'string' && item.length > 0 && !ids.includes(item)) {
        ids.push(item);
      }
    }
    return ids;
  } catch (error) {
    return [];
  }
}

export function addFormId(raw: string, formId: string): string {
  const ids = parseFormIds(raw);
  if (formId.length > 0 && !ids.includes(formId)) {
    ids.push(formId);
  }
  return JSON.stringify(ids);
}

export function removeFormId(raw: string, formId: string): string {
  return JSON.stringify(parseFormIds(raw).filter((id: string) => id !== formId));
}
