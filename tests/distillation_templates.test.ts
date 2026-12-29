import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_TEMPLATES,
  TEMPLATE_VERSION,
  parseTeacherOutput,
  renderDistillationPrompt,
  validateCustomTemplate,
} from '../server/model-intelligence/distillation/templates.ts';
import {DistillationError} from '../server/model-intelligence/distillation/types.ts';

test('Distillation Templates: built-in grounding, custom validation, version stamp & parsing', async (t) => {
  await t.test('1. Built-in templates inject grounded context and stamp TEMPLATE_VERSION', () => {
    for (const taskType of ['instruction', 'chat', 'qa'] as const) {
      const def = BUILTIN_TEMPLATES[taskType];
      assert.equal(def.version, TEMPLATE_VERSION);
      assert.ok(def.template.includes('{{context}}'));
      assert.match(def.template, /ONLY/i);

      const rendered = renderDistillationPrompt({
        taskType,
        context: 'OriginZero ships GHOST, LITE, EDGE, and LIVE tiers.',
      });
      assert.equal(rendered.templateId, taskType);
      assert.equal(rendered.templateVersion, TEMPLATE_VERSION);
      assert.ok(rendered.renderedPrompt.includes('OriginZero ships GHOST, LITE, EDGE, and LIVE tiers.'));
      assert.ok(!rendered.renderedPrompt.includes('{{context}}'));
    }
  });

  await t.test('2. Custom template without {{context}} placeholder is rejected', () => {
    assert.throws(
      () => validateCustomTemplate('Generate a question and answer with no placeholder.'),
      (err: unknown) => err instanceof DistillationError && err.code === 'INVALID_TEMPLATE'
    );
    assert.throws(
      () =>
        renderDistillationPrompt({
          taskType: 'instruction',
          context: 'Some verified fact.',
          customTemplate: 'Summarize this text strictly.',
        }),
      (err: unknown) => err instanceof DistillationError && err.code === 'INVALID_TEMPLATE'
    );
    assert.throws(
      () => validateCustomTemplate('   '),
      (err: unknown) => err instanceof DistillationError && err.code === 'INVALID_TEMPLATE'
    );
  });

  await t.test('3. Valid custom template renders context and preserves templateVersion', () => {
    const rendered = renderDistillationPrompt({
      taskType: 'instruction',
      context: 'Latency target is 120ms p95.',
      customTemplate: 'Respond with JSON {"prompt","completion"} strictly from:\n{{context}}',
    });
    assert.equal(rendered.templateId, 'custom');
    assert.equal(rendered.templateVersion, TEMPLATE_VERSION);
    assert.ok(rendered.renderedPrompt.includes('Latency target is 120ms p95.'));
  });

  await t.test('4. parseTeacherOutput parses JSON, fenced JSON, chat messages, and Q/A text', () => {
    const jsonRes = parseTeacherOutput(
      '```json\n{"prompt":"What are the tiers?","completion":"GHOST, LITE, EDGE, and LIVE."}\n```',
      'instruction'
    );
    assert.equal(jsonRes.prompt, 'What are the tiers?');
    assert.equal(jsonRes.completion, 'GHOST, LITE, EDGE, and LIVE.');

    const chatRes = parseTeacherOutput(
      JSON.stringify({
        messages: [
          {role: 'user', content: 'Which tier handles Playwright?'},
          {role: 'assistant', content: 'The LIVE tier handles Playwright rendering.'},
        ],
      }),
      'chat'
    );
    assert.equal(chatRes.prompt, 'Which tier handles Playwright?');
    assert.equal(chatRes.completion, 'The LIVE tier handles Playwright rendering.');
    assert.equal(chatRes.messages?.length, 2);

    const qaRes = parseTeacherOutput(
      'Question: What is the retention window?\nAnswer: 30 days by default.',
      'qa'
    );
    assert.equal(qaRes.prompt, 'What is the retention window?');
    assert.equal(qaRes.completion, '30 days by default.');
  });
});
