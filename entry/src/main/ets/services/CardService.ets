import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { formBindingData, formProvider } from '@kit.FormKit';
import {
  FORM_IDS_KEY,
  FORM_STORE_NAME,
  parseFormIds
} from '../core/FormStore';
import { CardPayload } from '../core/SystemPayloads';

export interface CardUpdateResult {
  total: number;
  updated: number;
}

export class CardService {
  static async updateCard(
    context: common.UIAbilityContext,
    payload: CardPayload
  ): Promise<CardUpdateResult> {
    let total = 0;
    let updated = 0;
    try {
      const store = await preferences.getPreferences(context, FORM_STORE_NAME);
      const rawValue = await store.get(FORM_IDS_KEY, '[]');
      const raw = typeof rawValue === 'string' ? rawValue : '[]';
      const formIds = parseFormIds(raw);
      total = formIds.length;
      for (const formId of formIds) {
        try {
          await formProvider.updateForm(
            formId,
            formBindingData.createFormBindingData(payload)
          );
          updated += 1;
        } catch (error) {
          // Keep updating other active card instances.
        }
      }
    } catch (error) {
      return { total, updated };
    }
    return { total, updated };
  }
}
