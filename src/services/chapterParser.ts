import { ChapterIndex } from '../types';

// Default pattern covers: 第X章/卷/回/节/集/篇/部, Chapter N, 序章/楔子/引子/序言/前言/尾声/后记, 番外篇 N
const DEFAULT_PATTERN =
  '^[\\s\\u3000]*(?:序章|楔子|引子|序言|前言|尾声|后记|番外篇?\\s*[零〇一二三四五六七八九十百千万0-9]*[^\\n]{0,40}|第\\s*[零〇一二三四五六七八九十百千万0-9]+\\s*[章回卷节集篇部][^\\n]{0,40}|Chapter\\s+\\d+[^\\n]{0,40})\\s*$';

export function buildChapterRegex(userPattern?: string): RegExp {
  const pattern = userPattern && userPattern.trim().length > 0 ? userPattern : DEFAULT_PATTERN;
  // 'm' enables ^/$ per line. Guard against user-supplied invalid patterns.
  try {
    return new RegExp(pattern, 'gm');
  } catch {
    return new RegExp(DEFAULT_PATTERN, 'gm');
  }
}

export function parseChapters(text: string, userPattern?: string): ChapterIndex[] {
  const regex = buildChapterRegex(userPattern);
  const matches: { title: string; start: number }[] = [];

  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const title = m[0].trim();
    matches.push({ title, start: m.index });
    // Avoid zero-width infinite loops.
    if (m.index === regex.lastIndex) regex.lastIndex++;
  }

  if (matches.length === 0) {
    return [{ title: '全文', start: 0, end: text.length }];
  }

  // If text before the first chapter heading has content, capture it as a preface.
  const chapters: ChapterIndex[] = [];
  if (matches[0].start > 0) {
    const preface = text.slice(0, matches[0].start).trim();
    if (preface.length > 0) {
      chapters.push({ title: '前言', start: 0, end: matches[0].start });
    }
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].start;
    const end = i + 1 < matches.length ? matches[i + 1].start : text.length;
    chapters.push({ title: matches[i].title, start, end });
  }

  return chapters;
}

export function sliceChapter(text: string, chapter: ChapterIndex): string {
  return text.slice(chapter.start, chapter.end).trim();
}
