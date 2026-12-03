/// <reference lib="dom" />
// P105: + adds another task to an answer; the block keeps its time and one answer, and Today lists the tasks apart.
import { expect, test } from '@playwright/test';
import { launch, shot, type Launched } from './helpers';

let s: Launched | undefined;
test.afterEach(async () => {
  await s?.close().catch(() => undefined);
  s = undefined;
});

test('a block can hold several tasks, added with + (P105)', async () => {
  s = await launch({ scale: 1 });
  await s.prompt.getByTestId('reminder-start').click();
  await s.debug.advance(900);
  const p = s.prompt.getByTestId('prompt-account');
  await p.getByLabel('Answer').fill('Email');
  await p.getByTestId('task-add').click();
  // The new line takes focus.
  await expect(p.getByLabel('Task 2')).toBeFocused();
  await p.getByLabel('Task 2').fill('Call with Sam');
  await p.getByTestId('task-add').click();
  await p.getByLabel('Task 3').press('Backspace'); // an empty line goes away
  await expect(p.getByLabel('Task 3')).toHaveCount(0);
  await shot(s.prompt, 'prompt-tasks');
  await p.getByTestId('account-save').click();
  await expect(p).toHaveCount(0);
  const row = s.db().prepare("SELECT name FROM sessions WHERE kind = 'open' AND status = 'done'").get() as { name: string };
  expect(row.name).toBe('Email + Call with Sam');

  const d = s.dashboard;
  await d.evaluate(() => window.spyder.openDashboard('today'));
  const block = d.getByTestId('block-row').filter({ hasText: 'Call with Sam' });
  await expect(block.getByTestId('block-task')).toHaveText(['Email', 'Call with Sam']);
  await shot(d, 'today-tasks');

  // Re-answering opens one line per task; × removes one.
  await block.getByTestId('block-answer').click();
  const edit = d.getByTestId('block-edit-row');
  await expect(edit.getByLabel('Task 2')).toHaveValue('Call with Sam');
  await edit.getByTestId('task-remove').click();
  await expect(edit.getByLabel('Answer')).toHaveValue('Call with Sam');
});
