import { Want } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import {
  formBindingData,
  FormExtensionAbility,
  formInfo
} from '@kit.FormKit';
import {
  addFormId,
  FORM_IDS_KEY,
  FORM_STORE_NAME,
  removeFormId
} from '../core/FormStore';

interface DefaultCardData {
  pendingCount: string;
  latestTitle: string;
  latestSummary: string;
}

const DEFAULT_CARD_DATA: DefaultCardData = {
  pendingCount: '0',
  latestTitle: '暂无待决策',
  latestSummary: '打开应用加载样例'
};

export default class EntryFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const rawFormId = want.parameters ? want.parameters[formInfo.FormParam.IDENTITY_KEY] : undefined;
    if (typeof rawFormId === 'string' && rawFormId.length > 0) {
      this.rememberFormId(rawFormId);
    }
    return formBindingData.createFormBindingData(DEFAULT_CARD_DATA);
  }

  onCastToNormalForm(formId: string): void {
  }

  onUpdateForm(formId: string): void {
  }

  onFormEvent(formId: string, message: string): void {
  }

  onRemoveForm(formId: string): void {
    this.forgetFormId(formId);
  }

  onAcquireFormState(want: Want): formInfo.FormState {
    return formInfo.FormState.READY;
  }

  private async rememberFormId(formId: string): Promise<void> {
    try {
      const store = await preferences.getPreferences(this.context, FORM_STORE_NAME);
      const rawValue = await store.get(FORM_IDS_KEY, '[]');
      const raw = typeof rawValue === 'string' ? rawValue : '[]';
      await store.put(FORM_IDS_KEY, addFormId(raw, formId));
      await store.flush();
    } catch (error) {
      // Card creation still succeeds even if metadata persistence fails.
    }
  }

  private async forgetFormId(formId: string): Promise<void> {
    try {
      const store = await preferences.getPreferences(this.context, FORM_STORE_NAME);
      const rawValue = await store.get(FORM_IDS_KEY, '[]');
      const raw = typeof rawValue === 'string' ? rawValue : '[]';
      await store.put(FORM_IDS_KEY, removeFormId(raw, formId));
      await store.flush();
    } catch (error) {
      // Removal cleanup is best-effort.
    }
  }
}
