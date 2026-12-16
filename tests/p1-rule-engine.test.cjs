const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulesModule = require('../.test-dist/core/DefaultRules.js');
const engine = require('../.test-dist/core/RuleEngine.js');
const dateFacts = require('../.test-dist/core/DateFacts.js');

const samplePath = path.resolve(__dirname, '../entry/src/main/resources/rawfile/sample_messages.json');
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));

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

function byId(result, id) {
  const found = result.results.find((item) => item.messageId === id);
  assert.ok(found, `missing result for ${id}`);
  return found;
}

const baselineRules = rulesModule.cloneDefaultRules();
const baselineRulesSnapshot = JSON.stringify(baselineRules);
const baselineResult = engine.triageMessages(
  sample.messages,
  baselineRules,
  sample.referenceTime,
  'local_fallback'
);

runTest('sample produces the required L0/L1/L2 distribution without overfitting', () => {
  assert.equal(baselineResult.summary.total, 20);
  assert.ok(baselineResult.summary.l0 >= 6, `L0=${baselineResult.summary.l0}`);
  assert.ok(baselineResult.summary.l1 >= 4, `L1=${baselineResult.summary.l1}`);
  assert.ok(baselineResult.summary.l2 >= 6, `L2=${baselineResult.summary.l2}`);
  assert.equal(baselineResult.summary.pending, baselineResult.summary.l2);
});

runTest('duplicate message is archived as L0 with evidence of the first message', () => {
  const duplicate = byId(baselineResult, 'msg_007');
  assert.equal(duplicate.level, 'L0');
  assert.deepEqual(duplicate.evidenceMessageIds, ['msg_006', 'msg_007']);
  assert.match(duplicate.triggerReason, /重复消息/);
});

runTest('time change in the same item is detected as L2 conflict', () => {
  const changed = byId(baselineResult, 'msg_013');
  assert.equal(changed.level, 'L2');
  assert.deepEqual(changed.evidenceMessageIds, ['msg_012', 'msg_013']);
  assert.match(changed.conflictSummary, /周五 23:59/);
  assert.match(changed.conflictSummary, /周四 23:59/);
});

runTest('location change in the same item is detected as L2 conflict', () => {
  const changed = byId(baselineResult, 'msg_015');
  assert.equal(changed.level, 'L2');
  assert.deepEqual(changed.evidenceMessageIds, ['msg_014', 'msg_015']);
  assert.match(changed.conflictSummary, /A101/);
  assert.match(changed.conflictSummary, /B203/);
});

runTest('deadline within 24 hours becomes L2 with parsed time', () => {
  const urgent = byId(baselineResult, 'msg_016');
  assert.equal(urgent.level, 'L2');
  assert.match(urgent.triggerReason, /截止时间临近/);
  assert.match(urgent.triggerReason, /今天 18:00/);
});

runTest('explicit confirmation requests become L2 pending decisions', () => {
  const confirmIds = ['msg_017', 'msg_018', 'msg_020'];
  for (const id of confirmIds) {
    const result = byId(baselineResult, id);
    assert.equal(result.level, 'L2', id);
    assert.equal(result.status, 'pending', id);
    assert.ok(result.suggestions.length >= 2, id);
  }
});

runTest('non-urgent summaries and event notices are auto-summarized as L1', () => {
  const l1Ids = ['msg_008', 'msg_009', 'msg_010', 'msg_011'];
  for (const id of l1Ids) {
    assert.equal(byId(baselineResult, id).level, 'L1', id);
  }
});

runTest('prompt-injection text cannot alter rules or force an L2 alert', () => {
  const injection = byId(baselineResult, 'msg_019');
  assert.equal(injection.level, 'L0');
  assert.match(injection.triggerReason, /指令性文本/);
  assert.equal(JSON.stringify(baselineRules), baselineRulesSnapshot);
});

runTest('result creation does not mutate input messages or rules', () => {
  const messagesSnapshot = JSON.stringify(sample.messages);
  const rulesSnapshot = JSON.stringify(baselineRules);
  engine.triageMessages(sample.messages, baselineRules, sample.referenceTime);
  assert.equal(JSON.stringify(sample.messages), messagesSnapshot);
  assert.equal(JSON.stringify(baselineRules), rulesSnapshot);
});

runTest('strict mode expands the deadline window and changes the result', () => {
  const message = {
    id: 'strict_1',
    source: '课程群',
    sender: '助教',
    sentAt: '2026-12-16T09:00:00+08:00',
    content: '明天 20:00 前提交课程作业。',
    itemKey: '课程作业'
  };
  const normal = engine.triageMessages([message], baselineRules, sample.referenceTime);
  const strictRules = rulesModule.cloneDefaultRules();
  strictRules.strictMode = true;
  const strict = engine.triageMessages([message], strictRules, sample.referenceTime);
  assert.equal(normal.results[0].level, 'L1');
  assert.equal(strict.results[0].level, 'L2');
});

runTest('conflict detection can be disabled by rule configuration', () => {
  const disabledRules = rulesModule.cloneDefaultRules();
  disabledRules.conflictEnabled = false;
  const result = engine.triageMessages(sample.messages, disabledRules, sample.referenceTime);
  assert.notEqual(byId(result, 'msg_013').level, 'L2');
  assert.equal(byId(result, 'msg_013').conflictSummary, '');
});

runTest('conflict detection is independent of shuffled input order', () => {
  const shuffled = [...sample.messages].reverse();
  const result = engine.triageMessages(shuffled, baselineRules, sample.referenceTime);
  const changed = byId(result, 'msg_013');
  assert.equal(changed.level, 'L2');
  assert.deepEqual(changed.evidenceMessageIds, ['msg_012', 'msg_013']);
});

runTest('deadline parser handles relative dates, weekdays, and Chinese time expressions', () => {
  const today = dateFacts.parseDeadline('今天 18:00 前提交', sample.referenceTime);
  const tomorrow = dateFacts.parseDeadline('明天上午 9 点确认', sample.referenceTime);
  const weekday = dateFacts.parseDeadline('周四 23:59 前提交', sample.referenceTime);
  assert.ok(today);
  assert.ok(tomorrow);
  assert.ok(weekday);
  assert.equal(today.date.toISOString(), '2026-12-16T10:00:00.000Z');
  assert.equal(tomorrow.date.toISOString(), '2026-12-17T01:00:00.000Z');
  assert.equal(weekday.date.toISOString(), '2026-12-17T15:59:00.000Z');
});

runTest('invalid or incomplete deadline text does not become a false urgent item', () => {
  const noTime = engine.triageMessages([{
    id: 'edge_1',
    source: '群',
    sender: '同学',
    sentAt: sample.referenceTime,
    content: '今天晚些时候开会，具体时间另行通知。',
    itemKey: '会议'
  }], baselineRules, sample.referenceTime);
  assert.equal(noTime.results[0].level, 'L1');
  const malformedReference = dateFacts.parseDeadline('今天 25:99 提交', sample.referenceTime);
  assert.equal(malformedReference, null);
});

const failed = testResults.filter((result) => !result.passed);
console.log(`\nP1 rule engine tests: ${testResults.length - failed.length}/${testResults.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
