const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tests = [];

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function runTest(name, fn) {
  try {
    fn();
    tests.push({ name, passed: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    tests.push({ name, passed: false, error });
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

runTest('required delivery documents exist', () => {
  for (const file of [
    'README.md',
    'docs/需求文档-分级决策提醒助手.md',
    'docs/阶段性实现目标与验收标准.md',
    'docs/选题论证.md',
    'docs/技术实现说明.md',
    'docs/测试与验证.md',
    'docs/发布准备.md'
  ]) {
    assert.equal(exists(file), true, `${file} is missing`);
  }
});

runTest('real DevEco emulator screenshots are archived', () => {
  for (const file of [
    'docs/screenshots/01-notification-permission.png',
    'docs/screenshots/02-triage-home.png',
    'docs/screenshots/03-pending-center.png',
    'docs/screenshots/04-service-card-home.png',
    'docs/screenshots/05-live-llm-suggestions.png'
  ]) {
    const full = path.join(root, file);
    assert.equal(fs.existsSync(full), true, `${file} is missing`);
    assert.ok(fs.statSync(full).size > 100000, `${file} is unexpectedly small`);
  }
});

runTest('project uses ArkUI V1 only and does not mix V2 decorators', () => {
  const index = read('entry/src/main/ets/pages/Index.ets');
  assert.match(index, /@State\s+/);
  assert.match(index, /@StorageProp\(/);
  for (const forbidden of ['@ComponentV2', '@Local ', '@Param ', '@ObservedV2', '@Trace']) {
    assert.equal(index.includes(forbidden), false, `mixed V2 decorator: ${forbidden}`);
  }
});

runTest('required HarmonyOS system capabilities are implemented', () => {
  const notification = read('entry/src/main/ets/services/NotificationService.ets');
  assert.match(notification, /requestEnableNotification/);
  assert.match(notification, /notificationManager\.publish/);
  assert.match(notification, /notificationManager\.cancel/);

  const cardService = read('entry/src/main/ets/services/CardService.ets');
  assert.match(cardService, /formProvider\.updateForm/);
  const formAbility = read('entry/src/main/ets/entryformability/EntryFormAbility.ets');
  assert.match(formAbility, /extends FormExtensionAbility/);
  const formConfig = JSON.parse(read('entry/src/main/resources/base/profile/form_config.json'));
  assert.equal(formConfig.forms[0].isDynamic, false);
  assert.equal(formConfig.forms[0].src, './ets/widget/pages/TriageCard.ets');
});

runTest('LLM agent uses HTTPS adapter, structured validation, whitelist and fallback', () => {
  const agent = read('entry/src/main/ets/core/AgentCore.ts');
  assert.match(agent, /STANDARD_AGENT_TOOLS/);
  assert.match(agent, /blockedTools/);
  assert.match(agent, /runAgentTriage/);
  assert.match(agent, /不可信数据/);
  const client = read('entry/src/main/ets/services/LlmHttpClient.ets');
  assert.match(client, /startsWith\('https:\/\/'\)/);
  assert.match(client, /httpRequest\.destroy\(\)/);
});

runTest('persistence never stores API key and validates corrupted data', () => {
  const codec = read('entry/src/main/ets/core/PersistenceCodec.ts');
  assert.equal(codec.includes('apiKey'), false);
  assert.match(codec, /parsePersistedSnapshot/);
  const store = read('entry/src/main/ets/services/AppStateStore.ets');
  assert.match(store, /preferences\.getPreferences/);
  assert.equal(store.includes('llmApiKey'), false);
});

runTest('module manifest registers internet permission and form extension', () => {
  const moduleConfig = read('entry/src/main/module.json5');
  assert.match(moduleConfig, /ohos\.permission\.INTERNET/);
  assert.match(moduleConfig, /EntryFormAbility/);
  assert.match(moduleConfig, /ohos\.extension\.form/);
});

runTest('git history contains staged development commits', () => {
  assert.equal(fs.existsSync(path.join(root, '.git')), true);
  const output = execFileSync('git', ['log', '--oneline'], { cwd: root, encoding: 'utf8' });
  const commits = output.trim().split(/\r?\n/).filter((line) => line.length > 0);
  assert.ok(commits.length >= 8, `expected staged git history, got ${commits.length}`);
  assert.ok(commits.some((line) => line.includes('P0')));
  assert.ok(commits.some((line) => line.includes('P5')));
});

const failed = tests.filter((item) => !item.passed);
console.log(`\nP6 delivery structure tests: ${tests.length - failed.length}/${tests.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
