const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulesModule = require('../.test-dist/core/DefaultRules.js');
const engine = require('../.test-dist/core/RuleEngine.js');
const store = require('../.test-dist/core/DecisionStore.js');
const codec = require('../.test-dist/core/PersistenceCodec.js');

const samplePath = path.resolve(__dirname, '../entry/src/main/resources/rawfile/sample_messages.json');
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
const defaultRules = rulesModule.cloneDefaultRules();
const baselineResults = engine.triageMessages(sample.messages, defaultRules, sample.referenceTime).results;
const state = {
  rules: defaultRules,
  messages: sample.messages,
  results: baselineResults,
  referenceTime: sample.referenceTime,
  llmEndpoint: 'https://api.example.com/v1/chat/completions',
  llmModel: 'test-model'
};

const tests = [];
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

function snapshotWith(overrides) {
  return { ...codec.buildPersistedSnapshot(state), ...overrides };
}

runTest('full state round-trips through Preferences snapshot without API key', () => {
  const snapshot = codec.buildPersistedSnapshot(state);
  assert.equal(JSON.stringify(snapshot).includes('apiKey'), false);
  const loaded = codec.parsePersistedSnapshot(snapshot, defaultRules);
  assert.equal(loaded.ok, true, loaded.error);
  assert.equal(loaded.hasData, true);
  assert.equal(loaded.state.messages.length, 20);
  assert.equal(loaded.state.results.length, 20);
  assert.equal(loaded.state.rules.deadlineThresholdHours, 24);
  assert.equal(loaded.state.llmEndpoint, state.llmEndpoint);
  assert.equal(loaded.state.llmModel, state.llmModel);
});

runTest('decision status and pending count survive persistence round-trip', () => {
  const updated = store.applyDecision(baselineResults, 'msg_013', 'adopted');
  const loaded = codec.parsePersistedSnapshot(
    codec.buildPersistedSnapshot({ ...state, results: updated }),
    defaultRules
  );
  assert.equal(loaded.ok, true, loaded.error);
  const decision = loaded.state.results.find((item) => item.messageId === 'msg_013');
  assert.equal(decision.status, 'adopted');
  const summary = engine.buildTriageSummary(loaded.state.results);
  assert.equal(summary.pending, 5);
  assert.equal(summary.l2, 6);
});

runTest('missing stored data is reported distinctly from corrupted data', () => {
  const missing = codec.parsePersistedSnapshot({
    rulesJson: '',
    messagesJson: '',
    resultsJson: '',
    referenceTime: '',
    llmEndpoint: '',
    llmModel: ''
  }, defaultRules);
  assert.equal(missing.ok, false);
  assert.equal(missing.hasData, false);
  assert.equal(missing.error, '');

  const corrupt = codec.parsePersistedSnapshot(snapshotWith({ rulesJson: '{bad' }), defaultRules);
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.hasData, true);
  assert.match(corrupt.error, /JSON 损坏/);
});

runTest('invalid rules are rejected and do not produce partial state', () => {
  const badRules = JSON.stringify({ ...defaultRules, deadlineThresholdHours: 0 });
  const loaded = codec.parsePersistedSnapshot(snapshotWith({ rulesJson: badRules }), defaultRules);
  assert.equal(loaded.ok, false);
  assert.match(loaded.error, /规则配置无效/);
  assert.equal(loaded.state.messages.length, 0);
  assert.equal(loaded.state.results.length, 0);
});

runTest('invalid messages and invalid reference time are rejected', () => {
  const badMessages = codec.parsePersistedSnapshot(
    snapshotWith({ messagesJson: JSON.stringify([{ id: 'x' }]) }),
    defaultRules
  );
  assert.equal(badMessages.ok, false);
  assert.match(badMessages.error, /消息无效/);

  const badTime = codec.parsePersistedSnapshot(
    snapshotWith({ referenceTime: 'not-a-date' }),
    defaultRules
  );
  assert.equal(badTime.ok, false);
  assert.match(badTime.error, /参考时间无效/);
});

runTest('orphan or malformed triage results reject the stored snapshot', () => {
  const orphan = baselineResults.map((item) => ({ ...item }));
  orphan[0].messageId = 'missing_id';
  const orphanResult = codec.parsePersistedSnapshot(
    snapshotWith({ resultsJson: JSON.stringify(orphan) }),
    defaultRules
  );
  assert.equal(orphanResult.ok, false);
  assert.match(orphanResult.error, /不存在的消息/);

  const malformed = baselineResults.map((item) => ({ ...item }));
  malformed[0].level = 'L9';
  const malformedResult = codec.parsePersistedSnapshot(
    snapshotWith({ resultsJson: JSON.stringify(malformed) }),
    defaultRules
  );
  assert.equal(malformedResult.ok, false);
  assert.match(malformedResult.error, /字段无效/);
});

runTest('all four decision statuses and modified rule fields round-trip accurately', () => {
  const rules = rulesModule.cloneDefaultRules();
  rules.strictMode = true;
  rules.fallbackOnly = true;
  rules.urgentKeywords = ['紧急', '马上'];
  let results = baselineResults;
  results = store.applyDecision(results, 'msg_013', 'adopted');
  results = store.applyDecision(results, 'msg_015', 'deferred');
  results = store.applyDecision(results, 'msg_016', 'handled');
  const loaded = codec.parsePersistedSnapshot(
    codec.buildPersistedSnapshot({ ...state, rules, results }),
    defaultRules
  );
  assert.equal(loaded.ok, true, loaded.error);
  assert.equal(loaded.state.rules.strictMode, true);
  assert.equal(loaded.state.rules.fallbackOnly, true);
  assert.deepEqual(loaded.state.rules.urgentKeywords, ['紧急', '马上']);
  assert.equal(loaded.state.results.find((item) => item.messageId === 'msg_015').status, 'deferred');
  assert.equal(loaded.state.results.find((item) => item.messageId === 'msg_016').status, 'handled');
});

const failed = tests.filter((item) => !item.passed);
console.log(`\nP5 persistence tests: ${tests.length - failed.length}/${tests.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
