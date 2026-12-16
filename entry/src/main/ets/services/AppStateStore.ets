import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { RuleConfig } from '../core/Models';
import {
  APP_STATE_RESULTS_KEY,
  APP_STATE_STORE_NAME,
  buildPersistedSnapshot,
  parsePersistedSnapshot,
  PersistedLoadResult,
  PersistedSnapshot,
  PersistedState
} from '../core/PersistenceCodec';

const KEY_HAS_DATA = 'hasData';
const KEY_RULES = 'rulesJson';
const KEY_MESSAGES = 'messagesJson';
const KEY_REFERENCE_TIME = 'referenceTime';
const KEY_LLM_ENDPOINT = 'llmEndpoint';
const KEY_LLM_MODEL = 'llmModel';

async function readString(
  store: preferences.Preferences,
  key: string,
  fallback: string
): Promise<string> {
  try {
    const value = await store.get(key, fallback);
    return typeof value === 'string' ? value : fallback;
  } catch (error) {
    return fallback;
  }
}

function emptySnapshot(): PersistedSnapshot {
  return {
    rulesJson: '',
    messagesJson: '',
    resultsJson: '',
    referenceTime: '',
    llmEndpoint: '',
    llmModel: ''
  };
}

export class AppStateStore {
  static async save(context: common.UIAbilityContext, state: PersistedState): Promise<boolean> {
    try {
      const store = await preferences.getPreferences(context, APP_STATE_STORE_NAME);
      const snapshot = buildPersistedSnapshot(state);
      await store.put(KEY_RULES, snapshot.rulesJson);
      await store.put(KEY_MESSAGES, snapshot.messagesJson);
      await store.put(APP_STATE_RESULTS_KEY, snapshot.resultsJson);
      await store.put(KEY_REFERENCE_TIME, snapshot.referenceTime);
      await store.put(KEY_LLM_ENDPOINT, snapshot.llmEndpoint);
      await store.put(KEY_LLM_MODEL, snapshot.llmModel);
      await store.put(KEY_HAS_DATA, '1');
      await store.flush();
      return true;
    } catch (error) {
      return false;
    }
  }

  static async load(
    context: common.UIAbilityContext,
    fallbackRules: RuleConfig
  ): Promise<PersistedLoadResult> {
    try {
      const store = await preferences.getPreferences(context, APP_STATE_STORE_NAME);
      const hasData = await readString(store, KEY_HAS_DATA, '0');
      if (hasData !== '1') {
        return parsePersistedSnapshot(emptySnapshot(), fallbackRules);
      }
      const snapshot: PersistedSnapshot = {
        rulesJson: await readString(store, KEY_RULES, ''),
        messagesJson: await readString(store, KEY_MESSAGES, ''),
        resultsJson: await readString(store, APP_STATE_RESULTS_KEY, ''),
        referenceTime: await readString(store, KEY_REFERENCE_TIME, ''),
        llmEndpoint: await readString(store, KEY_LLM_ENDPOINT, ''),
        llmModel: await readString(store, KEY_LLM_MODEL, '')
      };
      return parsePersistedSnapshot(snapshot, fallbackRules);
    } catch (error) {
      const fallback = parsePersistedSnapshot(emptySnapshot(), fallbackRules);
      return {
        ok: false,
        hasData: false,
        error: '读取本地存储失败',
        state: fallback.state
      };
    }
  }
}
