import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { sendWeixinAttachment } from '../adapters/weixin/weixin-outbound-media.js';

test('WeChat sends image and file attachments as native media', async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cti-weixin-outbound-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  const credentials = {
    botToken: 'fixture-token',
    ilinkBotId: 'fixture-bot',
    baseUrl: 'https://bot.example.test',
    cdnBaseUrl: 'https://cdn.example.test/c2c',
  };
  const original = Buffer.from('local file contents');
  for (const kind of ['image', 'file'] as const) {
    const filename = path.join(directory, kind === 'image' ? 'picture.png' : 'report.txt');
    await fs.writeFile(filename, original);
    let key: Buffer | undefined;
    const calls: string[] = [];
    globalThis.fetch = async (input, options) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname.endsWith('/getuploadurl')) {
        const data = JSON.parse(String(options?.body));
        assert.equal(data.media_type, kind === 'image' ? 1 : 3);
        assert.equal(data.rawsize, original.length);
        key = Buffer.from(data.aeskey, 'hex');
        return Response.json({ upload_param: 'fixture-upload' });
      }
      if (url.pathname.endsWith('/upload')) {
        assert.equal(new Headers(options?.headers).has('Authorization'), false);
        const decipher = crypto.createDecipheriv('aes-128-ecb', key!, null);
        const bytes = Buffer.from(options?.body as Uint8Array);
        assert.deepEqual(Buffer.concat([decipher.update(bytes), decipher.final()]), original);
        return new Response('', { headers: { 'x-encrypted-param': 'fixture-reference' } });
      }
      const { msg } = JSON.parse(String(options?.body));
      assert.equal(msg.context_token, 'fixture-context');
      const [item] = msg.item_list;
      assert.equal(item.type, kind === 'image' ? 2 : 4);
      assert.equal((item.image_item || item.file_item).media.encrypt_query_param, 'fixture-reference');
      if (kind === 'file') assert.equal(item.file_item.len, String(original.length));
      return Response.json({ ret: 0 });
    };
    const result = await sendWeixinAttachment(credentials, 'fixture-peer', 'fixture-context', { kind, path: filename });
    assert.ok(result.clientId);
    assert.deepEqual(calls, ['/ilink/bot/getuploadurl', '/c2c/upload', '/ilink/bot/sendmessage']);
  }
});
