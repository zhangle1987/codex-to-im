import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readDesktopSessionMirrorRecordStreamByFilePath } from '../desktop-sessions.js';
import { consumeMirrorRecords } from '../lib/bridge/mirror-turns.js';
import { collectFinalResponseArtifacts } from '../lib/bridge/turns/final-response-artifacts.js';

test('a desktop preview is retained without assistant text and deduplicated against a local link', async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cti-mirror-image-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const picture = path.join(directory, 'view (preview).png');
  const timeline = path.join(directory, 'timeline.jsonl');
  await fs.writeFile(picture, 'fixture');
  const event = (payload: unknown) => JSON.stringify({ timestamp: '2026-04-25T10:00:00.000Z', type: 'event_msg', payload });
  await fs.writeFile(timeline, [
    event({ type: 'task_started', turn_id: 'turn' }),
    event({ type: 'item_completed', thread_id: 'thread', turn_id: 'turn', item: { type: 'ImageView', path: pathToFileURL(picture).href } }),
    event({ type: 'task_complete', turn_id: 'turn' }),
  ].join('\n') + '\n', 'utf8');
  const records = readDesktopSessionMirrorRecordStreamByFilePath(timeline);
  const [turn] = consumeMirrorRecords({ threadId: 'thread', sessionId: 'session', pendingTurn: null }, records);
  assert.equal(turn?.text, '');
  assert.equal(turn?.images?.[0].path, picture);
  const parsed = collectFinalResponseArtifacts('[preview](<' + picture + '>)', turn.images);
  assert.equal(parsed.text, '');
  assert.equal(parsed.attachments.length, 1);
  const [other] = consumeMirrorRecords({ threadId: 'other', sessionId: 'session', pendingTurn: null }, records);
  assert.equal(other?.images, undefined);
});
