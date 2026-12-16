const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulesModule = require('../.test-dist/core/DefaultRules.js');
const engine = require('../.test-dist/core/RuleEngine.js');
const store = require('../.test-dist/core/DecisionStore.js');
const payloads = require('../.test-dist/core/SystemPayloads.js');
const formStore = require('../.test-dist/core/FormStore.js');

const samplePath = path.resolve(__dirname, '../entry/src/main/resources/rawfile/sample_messages.json');
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
const baseline = engine.triageMessages(
  sample.messages,
  rulesModule.cloneDefaultRules(),
  sample.referenceTime
);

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

runTest('pending results produce one summary notification and matching card payload', () => {
  const payload = payloads.buildSystemPayload(baseline.results);
  assert.equal(payload.shouldNotify, true);
  assert.equal(payload.notificationId, payloads.TRIAGE_NOTIFICATION_ID);
  assert.equal(payload.title, `发现 ${baseline.summary.pending} 条待决策事项`);
  assert.equal(payload.card.pendingCount, baseline.summary.pending.toString());
  assert.match(payload.card.latestTitle, /L2/);
  assert.ok(payload.text.includes('实验报告提交'));
  assert.ok(payload.card.latestSummary.length <= 40);
  assert.equal(payload.text.includes('食堂二楼'), false);
});

runTest('resolving one pending item updates counts without changing L2 total', () => {
  const updated = store.applyDecision(baseline.results, 'msg_013', 'adopted');
  const payload = payloads.buildSystemPayload(updated);
  assert.equal(payload.shouldNotify, true);
  assert.equal(payload.card.pendingCount, (baseline.summary.pending - 1).toString());
  assert.equal(payload.title, `发现 ${baseline.summary.pending - 1} 条待决策事项`);
});

runTest('resolving every pending item cancels notification and clears card state', () => {
  let results = baseline.results;
  for (const item of store.getPendingResults(results)) {
    results = store.applyDecision(results, item.messageId, 'handled');
  }
  const payload = payloads.buildSystemPayload(results);
  assert.equal(payload.shouldNotify, false);
  assert.equal(payload.title, '待决策已清空');
  assert.equal(payload.card.pendingCount, '0');
  assert.equal(payload.card.latestTitle, '暂无待决策');
});

runTest('empty results produce a stable no-notification payload', () => {
  const payload = payloads.buildSystemPayload([]);
  assert.equal(payload.shouldNotify, false);
  assert.equal(payload.card.pendingCount, '0');
  assert.equal(payload.text, '当前没有需要拍板的事项');
});

runTest('card form ids are parsed, deduplicated, added and removed safely', () => {
  assert.deepEqual(formStore.parseFormIds('not json'), []);
  assert.deepEqual(formStore.parseFormIds('{"x":1}'), []);
  assert.deepEqual(formStore.parseFormIds('["f1", 2, "", "f1", "f2"]'), ['f1', 'f2']);
  const added = formStore.addFormId('[]', 'f1');
  const addedAgain = formStore.addFormId(added, 'f1');
  assert.deepEqual(formStore.parseFormIds(addedAgain), ['f1']);
  const removed = formStore.removeFormId(addedAgain, 'f1');
  assert.deepEqual(formStore.parseFormIds(removed), []);
});

const failed = tests.filter((item) => !item.passed);
console.log(`\nP4 system payload tests: ${tests.length - failed.length}/${tests.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
