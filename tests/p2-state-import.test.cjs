const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulesModule = require('../.test-dist/core/DefaultRules.js');
const engine = require('../.test-dist/core/RuleEngine.js');
const importer = require('../.test-dist/core/ImportParser.js');
const store = require('../.test-dist/core/DecisionStore.js');
const rulesCodec = require('../.test-dist/core/RulesCodec.js');

const samplePath = path.resolve(__dirname, '../entry/src/main/resources/rawfile/sample_messages.json');
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
const baselineRules = rulesModule.cloneDefaultRules();
const baselineBatch = engine.triageMessages(sample.messages, baselineRules, sample.referenceTime);

const testResults = [];

function runTest(name, fn) {
  try {
    fn();
    testResults.push({ name, passed: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    testResults.push({ name, passed: false, error });
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

runTest('pasting multiple lines creates stable messages and derived item keys', () => {
  const result = importer.parsePastedMessages(
    '实验报告：周五 23:59 提交\n\n收到，谢谢\n今天 18:00 前提交报名表',
    sample.referenceTime,
    'manual'
  );
  assert.equal(result.ok, true, result.error);
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[0].id, 'manual_001');
  assert.equal(result.messages[0].itemKey, '实验报告');
  assert.equal(result.messages[1].id, 'manual_002');
  assert.notEqual(result.messages[1].itemKey, '');
  assert.equal(result.messages[2].content, '今天 18:00 前提交报名表');
});

runTest('empty paste is rejected without producing data', () => {
  const result = importer.parsePastedMessages('  \n\n ', sample.referenceTime);
  assert.equal(result.ok, false);
  assert.equal(result.messages.length, 0);
  assert.match(result.error, /至少一条/);
});

runTest('overlong pasted message is rejected with line-specific feedback', () => {
  const result = importer.parsePastedMessages('a'.repeat(501), sample.referenceTime);
  assert.equal(result.ok, false);
  assert.match(result.error, /第 1 条消息/);
});

runTest('JSON import accepts both message arrays and full sample batches', () => {
  const firstMessage = sample.messages[0];
  const arrayResult = importer.parseImportedJson(JSON.stringify([firstMessage]), sample.referenceTime);
  assert.equal(arrayResult.ok, true, arrayResult.error);
  assert.equal(arrayResult.messages.length, 1);
  assert.equal(arrayResult.referenceTime, sample.referenceTime);

  const batchResult = importer.parseImportedJson(JSON.stringify(sample), '2026-12-16T00:00:00+08:00');
  assert.equal(batchResult.ok, true, batchResult.error);
  assert.equal(batchResult.messages.length, 20);
  assert.equal(batchResult.referenceTime, sample.referenceTime);
});

runTest('invalid JSON and missing fields are rejected without partial data', () => {
  const invalidJson = importer.parseImportedJson('{bad json', sample.referenceTime);
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.messages.length, 0);
  assert.match(invalidJson.error, /JSON 解析失败/);

  const missing = importer.parseImportedJson(
    JSON.stringify([{ id: 'one', source: '群', sender: '用户', sentAt: sample.referenceTime, content: '' }]),
    sample.referenceTime
  );
  assert.equal(missing.ok, false);
  assert.match(missing.error, /itemKey/);
});

runTest('duplicate ids in imported JSON are rejected', () => {
  const duplicate = { ...sample.messages[0] };
  const result = importer.parseImportedJson(
    JSON.stringify([sample.messages[0], duplicate]),
    sample.referenceTime
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /duplicate message id/);
});

runTest('filtering separates L0, L1, L2 and ALL deterministically', () => {
  assert.equal(store.filterResults(baselineBatch.results, 'ALL').length, 20);
  assert.equal(
    store.filterResults(baselineBatch.results, 'L2').length,
    baselineBatch.summary.l2
  );
  assert.ok(store.filterResults(baselineBatch.results, 'L0').every((item) => item.level === 'L0'));
  assert.ok(store.filterResults(baselineBatch.results, 'L1').every((item) => item.level === 'L1'));
});

runTest('decision updates are immutable and recalculate pending count', () => {
  const originalSnapshot = JSON.stringify(baselineBatch.results);
  const updated = store.applyDecision(baselineBatch.results, 'msg_013', 'adopted');
  const updatedResult = updated.find((item) => item.messageId === 'msg_013');
  assert.equal(updatedResult.status, 'adopted');
  assert.equal(JSON.stringify(baselineBatch.results), originalSnapshot);
  const newSummary = engine.buildTriageSummary(updated);
  assert.equal(newSummary.pending, baselineBatch.summary.pending - 1);
  assert.equal(newSummary.l2, baselineBatch.summary.l2);
});

runTest('deferred and handled states are supported while non-L2 items remain unchanged', () => {
  const deferred = store.applyDecision(baselineBatch.results, 'msg_015', 'deferred');
  assert.equal(deferred.find((item) => item.messageId === 'msg_015').status, 'deferred');

  const handled = store.applyDecision(baselineBatch.results, 'msg_016', 'handled');
  assert.equal(handled.find((item) => item.messageId === 'msg_016').status, 'handled');

  const nonDecision = store.applyDecision(baselineBatch.results, 'msg_001', 'adopted');
  assert.equal(nonDecision.find((item) => item.messageId === 'msg_001').status, 'handled');

  const unknown = store.applyDecision(baselineBatch.results, 'missing_id', 'adopted');
  assert.equal(unknown.length, baselineBatch.results.length);
});

runTest('pending list contains only pending L2 items and lookup labels are stable', () => {
  const pending = store.getPendingResults(baselineBatch.results);
  assert.equal(pending.length, baselineBatch.summary.pending);
  assert.ok(pending.every((item) => item.level === 'L2' && item.status === 'pending'));
  assert.equal(store.findMessageById(sample.messages, 'msg_013').itemKey, '实验报告提交');
  assert.equal(store.levelLabel('L2'), 'L2 紧急/需拍板');
  assert.equal(store.statusLabel('pending'), '待决策');
});

runTest('rule drafts round-trip keywords and settings without duplicates', () => {
  const draft = rulesCodec.createRuleDraft(baselineRules);
  draft.urgentKeywords = '紧急，立即, 紧急\n马上';
  const validation = rulesCodec.validateRuleDraft(draft, baselineRules);
  assert.equal(validation.ok, true, validation.error);
  assert.deepEqual(validation.rules.urgentKeywords, ['紧急', '立即', '马上']);
  assert.equal(validation.rules.deadlineThresholdHours, baselineRules.deadlineThresholdHours);
});

runTest('invalid rule threshold is rejected and preserves the previous rules', () => {
  const draft = rulesCodec.createRuleDraft(baselineRules);
  draft.deadlineThresholdHours = '0';
  const invalidLow = rulesCodec.validateRuleDraft(draft, baselineRules);
  assert.equal(invalidLow.ok, false);
  assert.equal(invalidLow.rules, baselineRules);

  draft.deadlineThresholdHours = '999';
  assert.equal(rulesCodec.validateRuleDraft(draft, baselineRules).ok, false);

  draft.deadlineThresholdHours = 'abc';
  assert.equal(rulesCodec.validateRuleDraft(draft, baselineRules).ok, false);
});

runTest('saved rule changes actually affect subsequent triage', () => {
  const draft = rulesCodec.createRuleDraft(baselineRules);
  draft.strictMode = true;
  draft.summaryKeywords = '课程作业';
  draft.deadlineThresholdHours = '48';
  const saved = rulesCodec.validateRuleDraft(draft, baselineRules);
  const message = {
    id: 'rule_effect',
    source: '课程群',
    sender: '助教',
    sentAt: sample.referenceTime,
    content: '明天 20:00 前提交课程作业。',
    itemKey: '课程作业'
  };
  const before = engine.triageMessages([message], baselineRules, sample.referenceTime);
  const after = engine.triageMessages([message], saved.rules, sample.referenceTime);
  assert.equal(before.results[0].level, 'L1');
  assert.equal(after.results[0].level, 'L2');
});

runTest('re-triage preserves user decisions when the same L2 reason is unchanged', () => {
  const adopted = store.applyDecision(baselineBatch.results, 'msg_013', 'adopted');
  const nextBatch = engine.triageMessages(sample.messages, baselineRules, sample.referenceTime);
  const preserved = store.preserveDecisionStatuses(adopted, nextBatch.results);
  assert.equal(preserved.find((item) => item.messageId === 'msg_013').status, 'adopted');
  assert.equal(
    engine.buildTriageSummary(preserved).pending,
    baselineBatch.summary.pending - 1
  );
});

runTest('changed L2 reason resets the decision to pending while preserving other items', () => {
  const adopted = store.applyDecision(baselineBatch.results, 'msg_013', 'adopted');
  const nextBatch = engine.triageMessages(sample.messages, baselineRules, sample.referenceTime);
  const changed = nextBatch.results.map((item) => {
    if (item.messageId === 'msg_013') {
      return { ...item, triggerReason: `${item.triggerReason}；规则发生变化` };
    }
    return { ...item };
  });
  const preserved = store.preserveDecisionStatuses(adopted, changed);
  assert.equal(preserved.find((item) => item.messageId === 'msg_013').status, 'pending');
});

runTest('render keys change when LLM suggestions or summaries change', () => {
  const base = baselineBatch.results.find((item) => item.messageId === 'msg_016');
  const withSuggestion = {
    ...base,
    suggestions: ['建议尽快提交报名表', ...base.suggestions]
  };
  const changedSummary = {
    ...base,
    summary: `${base.summary}（模型增强）`
  };
  assert.equal(store.resultRenderKey(base), store.resultRenderKey({ ...base }));
  assert.notEqual(store.resultRenderKey(base), store.resultRenderKey(withSuggestion));
  assert.notEqual(store.resultRenderKey(base), store.resultRenderKey(changedSummary));
});

const failed = testResults.filter((result) => !result.passed);
console.log(`\nP2 state/import tests: ${testResults.length - failed.length}/${testResults.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
