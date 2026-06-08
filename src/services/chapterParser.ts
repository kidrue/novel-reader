import { ChapterIndex } from '../types';

// Bump when parsing/encoding-detection logic changes so already-imported books
// get re-detected and re-parsed on next open.
export const CHAPTERS_VERSION = 3;

// Headings whose body (text up to the next heading) is shorter than this are
// treated as table-of-contents / stray entries rather than real chapters. A
// leading 目录 block lists titles on adjacent lines, so each catalog entry has
// an essentially empty body — this is what makes them "click → no content".
const MIN_CHAPTER_BODY = 30;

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
  const matches: { title: string; start: number; headEnd: number }[] = [];

  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const title = m[0].trim();
    matches.push({ title, start: m.index, headEnd: m.index + m[0].length });
    // Avoid zero-width infinite loops.
    if (m.index === regex.lastIndex) regex.lastIndex++;
  }

  if (matches.length === 0) {
    return [{ title: '全文', start: 0, end: text.length }];
  }

  // Drop catalog/stray headings: a real chapter has substantial body text
  // between its title and the next heading; a 目录 entry has ~none. Body length
  // is measured against the *original* adjacency (gap to the next raw match).
  const kept = matches.filter((cur, i) => {
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : text.length;
    return text.slice(cur.headEnd, nextStart).trim().length >= MIN_CHAPTER_BODY;
  });

  // If filtering wiped everything (degenerate input), keep the raw matches.
  const effective = kept.length > 0 ? kept : matches;

  // Build chapters from the kept headings; each spans to the next kept heading.
  const chapters: ChapterIndex[] = [];

  // Capture leading content before the first real chapter as a preface.
  if (effective[0].start > 0) {
    const preface = text.slice(0, effective[0].start).trim();
    if (preface.length > 0) {
      chapters.push({ title: '前言', start: 0, end: effective[0].start });
    }
  }

  for (let i = 0; i < effective.length; i++) {
    const start = effective[i].start;
    const end = i + 1 < effective.length ? effective[i + 1].start : text.length;
    chapters.push({ title: effective[i].title, start, end });
  }

  return chapters;
}

export function sliceChapter(text: string, chapter: ChapterIndex): string {
  return text.slice(chapter.start, chapter.end).trim();
}
