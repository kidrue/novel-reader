import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import * as chardet from 'chardet';
import * as iconv from 'iconv-lite';
import { BookMeta } from '../types';
import { parseChapters, sliceChapter, CHAPTERS_VERSION } from './chapterParser';

// Validate that a buffer is well-formed UTF-8. Pure ASCII counts as valid.
// Used to choose between UTF-8 and GB18030, which are the two encodings that
// dominate Chinese TXT files and the two chardet most often confuses.
function isLikelyUtf8(buffer: Buffer): boolean {
  const n = buffer.length;
  let i = 0;
  while (i < n) {
    const b = buffer[i];
    if (b < 0x80) {
      i++;
      continue;
    }
    let extra: number;
    if (b >= 0xc2 && b <= 0xdf) extra = 1;
    else if (b >= 0xe0 && b <= 0xef) extra = 2;
    else if (b >= 0xf0 && b <= 0xf4) extra = 3;
    else return false; // invalid lead byte (0x80–0xC1, 0xF5–0xFF)
    if (i + extra >= n) return true; // truncated trailing char — treat as ok
    for (let j = 1; j <= extra; j++) {
      const c = buffer[i + j];
      if (c < 0x80 || c > 0xbf) return false; // bad continuation byte
    }
    i += extra + 1;
  }
  return true;
}

function detectEncoding(buffer: Buffer): string {
  // Check BOM first.
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf-8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';

  const detected = chardet.detect(buffer)?.toLowerCase();
  if (detected) {
    // chardet is reliable when it reports UTF-8 — but verify, since it labels
    // some GBK files "utf-8"; if invalid, treat as Chinese instead.
    if (detected === 'utf-8') {
      return isLikelyUtf8(buffer) ? 'utf-8' : 'gb18030';
    }
    // Trust Unicode and CJK detections.
    if (detected.startsWith('utf-16')) return detected;
    if (/^(gb|big5|euc|shift|windows-31j)/.test(detected) && iconv.encodingExists(detected)) {
      return detected;
    }
    // Otherwise chardet most likely guessed a Western single-byte encoding
    // (ISO-8859-1 / windows-1252 / ascii) for CJK text — ignore it and decide
    // by structure below.
  }

  // Not Unicode/known-CJK: well-formed UTF-8 → utf-8; else assume Chinese.
  // GB18030 is a superset of GBK and decodes virtually all simplified-Chinese TXT.
  return isLikelyUtf8(buffer) ? 'utf-8' : 'gb18030';
}

export interface LoadedBook {
  text: string;
  encoding: string;
}

export async function readTxtFile(
  filePath: string,
  encodingHint?: string
): Promise<LoadedBook> {
  const buffer = await fs.readFile(filePath);
  // Reuse the encoding detected at import time when available; chardet over a
  // whole buffer is expensive and unnecessary once we already know it.
  const encoding =
    encodingHint && iconv.encodingExists(encodingHint)
      ? encodingHint.toLowerCase()
      : detectEncoding(buffer);
  if (!iconv.encodingExists(encoding)) {
    throw new Error(`不支持的文本编码: ${encoding}`);
  }
  const text = iconv.decode(buffer, encoding).replace(/\r\n?/g, '\n');
  return { text, encoding };
}

// ---------- Session-level decoded-text cache ----------
// Decoding (read + chardet + iconv + newline normalize) a whole novel is the
// dominant cost of opening a chapter. The fully decoded text is invariant for a
// given file, so we decode once per session and slice chapters from memory.
interface DecodedEntry {
  text: string;
  mtimeMs: number;
  size: number;
}

const decodedCache = new Map<string, DecodedEntry>();
const MAX_CACHED_BOOKS = 3;

async function getDecodedText(book: BookMeta): Promise<string> {
  const stat = await fs.stat(book.path);
  const hit = decodedCache.get(book.path);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    // Mark as most-recently-used.
    decodedCache.delete(book.path);
    decodedCache.set(book.path, hit);
    return hit.text;
  }

  const { text } = await readTxtFile(book.path, book.encoding);
  decodedCache.set(book.path, { text, mtimeMs: stat.mtimeMs, size: stat.size });
  while (decodedCache.size > MAX_CACHED_BOOKS) {
    const oldest = decodedCache.keys().next().value;
    if (oldest === undefined) break;
    decodedCache.delete(oldest);
  }
  return text;
}

/** Drop cached decoded text. Call with no argument to clear everything. */
export function clearDecodedCache(filePath?: string): void {
  if (filePath) decodedCache.delete(filePath);
  else decodedCache.clear();
}

export async function importBook(
  filePath: string,
  userChapterRegex: string | undefined,
  maxFileSizeMB: number
): Promise<BookMeta> {
  const stat = await fs.stat(filePath);
  const limit = maxFileSizeMB * 1024 * 1024;
  if (stat.size > limit) {
    throw new Error(`文件超过大小上限 (${maxFileSizeMB}MB)`);
  }

  const { text, encoding } = await readTxtFile(filePath);
  const chapters = parseChapters(text, userChapterRegex);
  const now = Date.now();
  const title = path.basename(filePath, path.extname(filePath));

  return {
    id: crypto.randomUUID(),
    title,
    path: filePath,
    encoding,
    addedAt: now,
    lastReadAt: now,
    chapters,
    chaptersVersion: CHAPTERS_VERSION
  };
}

/**
 * Re-detect encoding and re-parse chapters from scratch (ignoring any stored
 * encoding hint), and refresh the decode cache with the correctly-decoded text.
 * Used to heal books imported by an older/buggier detector or parser.
 */
export async function reparseBook(
  book: BookMeta,
  userChapterRegex?: string
): Promise<{ encoding: string; chapters: BookMeta['chapters'] }> {
  const stat = await fs.stat(book.path);
  // No encoding hint → force fresh (improved) detection.
  const { text, encoding } = await readTxtFile(book.path);
  decodedCache.set(book.path, { text, mtimeMs: stat.mtimeMs, size: stat.size });
  while (decodedCache.size > MAX_CACHED_BOOKS) {
    const oldest = decodedCache.keys().next().value;
    if (oldest === undefined) break;
    decodedCache.delete(oldest);
  }
  return { encoding, chapters: parseChapters(text, userChapterRegex) };
}

export async function loadChapterText(
  book: BookMeta,
  chapterIndex: number
): Promise<string> {
  if (chapterIndex < 0 || chapterIndex >= book.chapters.length) {
    throw new Error('章节索引越界');
  }
  const text = await getDecodedText(book);
  return sliceChapter(text, book.chapters[chapterIndex]);
}

export function pickTxtFile(): Thenable<vscode.Uri[] | undefined> {
  return vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    filters: { 'TXT 小说': ['txt'] },
    openLabel: '导入小说'
  });
}
