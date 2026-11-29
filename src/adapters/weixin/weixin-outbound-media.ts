import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OutboundAttachment } from '../../lib/bridge/types.js';
import { sendMessage, weixinRequest } from './weixin-api.js';
import { MessageItemType, type MessageItem, type WeixinCredentials } from './weixin-types.js';

const MAX_IMAGE_OR_FILE_BYTES = 20 * 1024 * 1024;

interface UploadResponse {
  upload_full_url?: string;
  upload_param?: string;
  ret?: number;
  errcode?: number;
  errmsg?: string;
}

export async function sendWeixinAttachment(
  credentials: WeixinCredentials,
  peer: string,
  contextToken: string,
  attachment: OutboundAttachment,
): Promise<{ clientId: string }> {
  if (!path.isAbsolute(attachment.path)) throw new Error('WeChat attachments require an absolute path');
  const stat = await fs.stat(attachment.path);
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_OR_FILE_BYTES) {
    throw new Error('WeChat attachments must be nonempty files of at most 20 MiB');
  }
  const plaintext = await fs.readFile(attachment.path);
  if (!plaintext.length || plaintext.length > MAX_IMAGE_OR_FILE_BYTES) throw new Error('WeChat attachment size changed');
  const aesKey = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-ecb', aesKey, null);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const filekey = crypto.randomBytes(16).toString('hex');
  const image = attachment.kind === 'image';
  const upload = await weixinRequest<UploadResponse>(credentials, 'getuploadurl', {
    filekey,
    media_type: image ? 1 : 3,
    to_user_id: peer,
    rawsize: plaintext.length,
    rawfilemd5: crypto.createHash('md5').update(plaintext).digest('hex'),
    filesize: encrypted.length,
    no_need_thumb: true,
    aeskey: aesKey.toString('hex'),
    base_info: { channel_version: 'codex-to-im-weixin/1.0' },
  }, 30_000);
  if (upload.errcode || upload.ret) throw new Error('WeChat rejected getuploadurl (' + (upload.errcode || upload.ret) + ')');
  const url = upload.upload_full_url ? new URL(upload.upload_full_url) : new URL(credentials.cdnBaseUrl.replace(/\/+$/, '') + '/upload');
  if (!upload.upload_full_url) {
    if (!upload.upload_param) throw new Error('WeChat returned no media upload URL');
    url.searchParams.set('encrypted_query_param', upload.upload_param);
    url.searchParams.set('filekey', filekey);
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid WeChat media upload URL');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(encrypted),
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error('WeChat media upload failed (HTTP ' + response.status + ')');
  const downloadReference = response.headers.get('x-encrypted-param');
  if (!downloadReference) throw new Error('WeChat media upload returned no download reference');
  const media = {
    encrypt_query_param: downloadReference,
    aes_key: Buffer.from(aesKey.toString('hex')).toString('base64'),
    encrypt_type: 1,
  };
  const item: MessageItem = image
    ? { type: MessageItemType.IMAGE, image_item: { media, mid_size: encrypted.length } }
    : { type: MessageItemType.FILE, file_item: { media, file_name: path.basename(attachment.name || attachment.path), len: String(plaintext.length) } };
  return sendMessage(credentials, peer, [item], contextToken);
}
