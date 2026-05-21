import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import * as chardet from 'chardet';
import * as iconv from 'iconv-lite';
import { BookMeta } from '../types';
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

export async function readTxtFile(filePath: string): Promise<LoadedBook> {
  const buffer = await fs.readFile(filePath);
  const encoding = detectEncoding(buffer);
  if (!iconv.encodingExists(encoding)) {
    throw new Error(`不支持的文本编码: ${encoding}`);
  }
  const text = iconv.decode(buffer, encoding).replace(/\r\n?/g, '\n');
  return { text, encoding };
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

export function pickTxtFile(): Thenable<vscode.Uri[] | undefined> {
  return vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    filters: { 'TXT 小说': ['txt'] },
    openLabel: '导入小说'
  });
}
