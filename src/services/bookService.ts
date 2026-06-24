import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import * as chardet from 'chardet';
import * as iconv from 'iconv-lite';
import { BookMeta, ChapterIndex, SearchHit } from '../types';
import { parseChapters, sliceChapter } from './chapterParser';

function detectEncoding(buffer: Buffer): string {
  // Check BOM first.
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf-8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';

  const detected = chardet.detect(buffer);
  if (detected && iconv.encodingExists(detected)) {
    return detected.toLowerCase();
  }
  // Fallback: GBK is the most common for unmarked Chinese TXT.
  return 'gbk';
}

export interface LoadedBook {
  text: string;
  encoding: string;
}

// In-memory cache of decoded full text, keyed by file path. Invalidated when the
// file's size or mtime changes. Avoids re-reading + re-decoding the whole file on
// every chapter switch, which is costly for large novels.
interface CacheEntry {
  mtimeMs: number;
  size: number;
  loaded: LoadedBook;
}
const textCache = new Map<string, CacheEntry>();

export function invalidateCache(filePath?: string): void {
  if (filePath) {
    textCache.delete(filePath);
  } else {
    textCache.clear();
  }
}

function decodeBuffer(buffer: Buffer): LoadedBook {
  const encoding = detectEncoding(buffer);
  if (!iconv.encodingExists(encoding)) {
    throw new Error(`不支持的文本编码: ${encoding}`);
  }
  const text = iconv.decode(buffer, encoding).replace(/\r\n?/g, '\n');
  return { text, encoding };
}

export async function readTxtFile(filePath: string): Promise<LoadedBook> {
  let stat: import('fs').Stats;
  try {
    stat = await fs.stat(filePath);
  } catch {
    invalidateCache(filePath);
    throw new Error(`无法读取文件，可能已被移动或删除：${filePath}`);
  }

  const cached = textCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.loaded;
  }

  const buffer = await fs.readFile(filePath);
  const loaded = decodeBuffer(buffer);
  textCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, loaded });
  return loaded;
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
    chapters
  };
}

export async function loadChapterText(
  book: BookMeta,
  chapterIndex: number
): Promise<string> {
  if (chapterIndex < 0 || chapterIndex >= book.chapters.length) {
    throw new Error('章节索引越界');
  }
  const { text } = await readTxtFile(book.path);
  return sliceChapter(text, book.chapters[chapterIndex]);
}

// Re-parse chapters using the (possibly updated) regex, returning a new BookMeta.
// Preserves identity/metadata; only the chapter index is refreshed.
export async function rescanChapters(
  book: BookMeta,
  userChapterRegex: string | undefined
): Promise<BookMeta> {
  invalidateCache(book.path);
  const { text, encoding } = await readTxtFile(book.path);
  const chapters = parseChapters(text, userChapterRegex);
  return { ...book, encoding, chapters };
}

const MAX_SEARCH_HITS = 200;
const SNIPPET_RADIUS = 30; // characters of context on each side of a hit

export async function searchBook(
  book: BookMeta,
  keyword: string
): Promise<SearchHit[]> {
  const needle = keyword.trim();
  if (needle.length === 0) return [];

  const { text } = await readTxtFile(book.path);
  const hits: SearchHit[] = [];
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();

  let from = 0;
  while (hits.length < MAX_SEARCH_HITS) {
    const idx = lowerText.indexOf(lowerNeedle, from);
    if (idx === -1) break;

    const chapterIndex = locateChapter(book.chapters, idx);
    const chapter = book.chapters[chapterIndex];
    const rawStart = Math.max(chapter ? chapter.start : 0, idx - SNIPPET_RADIUS);
    const rawEnd = Math.min(
      chapter ? chapter.end : text.length,
      idx + needle.length + SNIPPET_RADIUS
    );
    const snippet = text.slice(rawStart, rawEnd).replace(/\s+/g, ' ').trim();

    hits.push({
      chapterIndex,
      chapterTitle: chapter ? chapter.title : '',
      offset: idx - (chapter ? chapter.start : 0),
      snippet
    });

    from = idx + needle.length;
  }

  return hits;
}

// Binary search the chapter whose [start, end) range contains the offset.
function locateChapter(chapters: ChapterIndex[], offset: number): number {
  let lo = 0;
  let hi = chapters.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const ch = chapters[mid];
    if (offset < ch.start) hi = mid - 1;
    else if (offset >= ch.end) lo = mid + 1;
    else return mid;
  }
  return Math.max(0, Math.min(chapters.length - 1, lo));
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
