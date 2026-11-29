import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OutboundAttachment } from './types.js';

export function localImageAttachment(location: string): OutboundAttachment | undefined {
  try {
    let filename = location.trim().replace(/^<(.*)>$/, '$1');
    if (/^file:\/\//i.test(filename)) filename = fileURLToPath(filename);
    if (!path.isAbsolute(filename) || /(?:^|[\\/])\.codepilot-uploads(?:[\\/]|$)/i.test(filename)) return;
    if (!fs.existsSync(filename)) filename = decodeURIComponent(filename);
    if (!/\.(png|jpe?g|gif|webp|bmp)$/i.test(filename)) return;
    const stat = fs.statSync(filename);
    if (!stat.isFile() || !stat.size) return;
    return { kind: 'image', path: path.normalize(filename) };
  } catch {
    return undefined;
  }
}

export function extractLocalImageLinks(text: string): { text: string; attachments: OutboundAttachment[] } {
  const attachments: OutboundAttachment[] = [];
  const convert = (segment: string) => segment.replace(
    /!?\[([^\]\n]*)\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g,
    (original: string, caption: string, location: string) => {
      const attachment = localImageAttachment(location);
      if (!attachment) return original;
      attachments.push({ ...attachment, caption: caption.trim() || undefined });
      return '';
    },
  );
  const fences = /^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1\2[ \t]*(?=\r?$)|(?![\s\S]))/gm;
  let offset = 0;
  let clean = '';
  for (const match of text.matchAll(fences)) {
    clean += convert(text.slice(offset, match.index)) + match[0];
    offset = match.index + match[0].length;
  }
  clean += convert(text.slice(offset));
  return { text: clean.replace(/\n{3,}/g, '\n\n').trim(), attachments };
}
