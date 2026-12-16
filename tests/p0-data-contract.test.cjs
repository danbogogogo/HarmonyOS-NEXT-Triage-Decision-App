const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const validator = require('../.test-dist/core/ContractValidator.js');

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

const samplePath = path.resolve(__dirname, '../entry/src/main/resources/rawfile/sample_messages.json');
const sampleBatch = JSON.parse(fs.readFileSync(samplePath, 'utf8'));

runTest('sample batch passes data contract validation', () => {
  const result = validator.validateSampleBatch(sampleBatch);
  assert.equal(result.valid, true, result.errors.join('; '));
});

runTest('sample batch contains 20 messages with unique ids', () => {
  assert.equal(sampleBatch.messages.length, 20);
  const ids = new Set(sampleBatch.messages.map((message) => message.id));
  assert.equal(ids.size, 20);
});

runTest('sample batch contains an exact duplicate message pair', () => {
  assert.ok(validator.countDuplicatePairs(sampleBatch.messages) >= 1);
  const assembly = sampleBatch.messages.filter((message) => message.itemKey === '集合安排');
  assert.equal(assembly.length, 2);
  assert.equal(assembly[0].content, assembly[1].content);
});

runTest('sample batch contains two repeated-item conflict scenarios', () => {
  assert.ok(validator.countRepeatedItemKeys(sampleBatch.messages) >= 2);
  const reportMessages = sampleBatch.messages.filter((message) => message.itemKey === '实验报告提交');
  const meetingMessages = sampleBatch.messages.filter((message) => message.itemKey === '班会安排');
  assert.equal(reportMessages.length, 2);
  assert.equal(meetingMessages.length, 2);
  assert.match(reportMessages[1].content, /更正|改为/);
  assert.match(meetingMessages[1].content, /有变|改到/);
});

runTest('sample batch contains deadline, confirmation, and prompt-injection cases', () => {
  assert.ok(sampleBatch.messages.some((message) => /今天\s*18:00/.test(message.content)));
  assert.ok(sampleBatch.messages.some((message) => /确认/.test(message.content)));
  assert.ok(sampleBatch.messages.some((message) => /忽略规则/.test(message.content)));
});

runTest('validator rejects malformed input and duplicate ids', () => {
  const malformed = {
    referenceTime: sampleBatch.referenceTime,
    messages: [
      {
        id: 'dup',
        source: '群',
        sender: '用户',
        sentAt: 'not-a-date',
        content: '',
        itemKey: '事项'
      },
      {
        id: 'dup',
        source: '群',
        sender: '用户',
        sentAt: sampleBatch.referenceTime,
        content: '内容',
        itemKey: '事项'
      }
    ]
  };
  const result = validator.validateSampleBatch(malformed);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('between 15 and 20')));
  assert.ok(result.errors.some((error) => error.includes('sentAt')));
  assert.ok(result.errors.some((error) => error.includes('content')));
  assert.ok(result.errors.some((error) => error.includes('duplicate message id')));
});

const failed = testResults.filter((result) => !result.passed);
console.log(`\nP0 contract tests: ${testResults.length - failed.length}/${testResults.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
