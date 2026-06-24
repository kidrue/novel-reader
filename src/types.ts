export type ThemeName = 'dark' | 'light' | 'sepia';

export interface ChapterIndex {
  title: string;
  start: number; // character offset (inclusive)
  end: number;   // character offset (exclusive)
}

export interface BookMeta {
  id: string;
  title: string;
  path: string;
  encoding: string;
  addedAt: number;
  lastReadAt: number;
  chapters: ChapterIndex[];
}

export interface ReadProgress {
  chapterIndex: number;
  scrollRatio: number; // 0 ~ 1
}

export interface Bookmark {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  scrollRatio: number; // 0 ~ 1
  excerpt: string;     // short snippet near the bookmarked position
  createdAt: number;
}

export type ReadingWidth = 'narrow' | 'medium' | 'wide';

export interface Settings {
  theme: ThemeName;
  fontSize: number;       // px
  fontFamily: string;
  lineHeight: number;     // unitless multiplier, e.g. 1.8
  readingWidth: ReadingWidth;
  paragraphSpacing: number; // em between paragraphs
}

export interface SearchHit {
  chapterIndex: number;
  chapterTitle: string;
  offset: number;  // character offset within the chapter
  snippet: string; // surrounding context
}

export interface PluginState {
  books: Record<string, BookMeta>;
  progress: Record<string, ReadProgress>;
  bookmarks: Record<string, Bookmark[]>;
  currentBookId: string | null;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'sepia',
  fontSize: 18,
  fontFamily: '',
  lineHeight: 1.8,
  readingWidth: 'medium',
  paragraphSpacing: 0.8
};

export const DEFAULT_STATE: PluginState = {
  books: {},
  progress: {},
  bookmarks: {},
  currentBookId: null,
  settings: DEFAULT_SETTINGS
};

// ---------- Messages ----------

export type ExtToWebMsg =
  | { type: 'init'; state: PluginState }
  | {
      type: 'bookOpened';
      book: BookMeta;
      chapterIndex: number;
      chapterText: string;
      progress: ReadProgress;
      bookmarks: Bookmark[];
    }
  | {
      type: 'chapterText';
      chapterIndex: number;
      text: string;
      scrollRatio?: number;
      highlight?: string; // keyword to highlight after navigating from search
    }
  | { type: 'bookmarksUpdated'; bookId: string; bookmarks: Bookmark[] }
  | { type: 'searchResults'; keyword: string; hits: SearchHit[] }
  | { type: 'stateUpdated'; state: PluginState }
  | { type: 'error'; message: string };

export type WebToExtMsg =
  | { type: 'ready' }
  | { type: 'importBook' }
  | { type: 'openBook'; bookId: string }
  | { type: 'loadChapter'; bookId: string; chapterIndex: number; highlight?: string }
  | {
      type: 'saveProgress';
      bookId: string;
      chapterIndex: number;
      scrollRatio: number;
    }
  | { type: 'updateSettings'; settings: Partial<Settings> }
  | { type: 'deleteBook'; bookId: string }
  | { type: 'rescanChapters'; bookId: string }
  | {
      type: 'addBookmark';
      bookId: string;
      chapterIndex: number;
      scrollRatio: number;
      excerpt: string;
    }
  | { type: 'deleteBookmark'; bookId: string; bookmarkId: string }
  | { type: 'jumpBookmark'; bookId: string; bookmarkId: string }
  | { type: 'searchBook'; bookId: string; keyword: string };
