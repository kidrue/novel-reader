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

export interface Settings {
  theme: ThemeName;
  fontSize: number;   // px
  fontFamily: string;
}

export interface PluginState {
  books: Record<string, BookMeta>;
  progress: Record<string, ReadProgress>;
  currentBookId: string | null;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'sepia',
  fontSize: 18,
  fontFamily: ''
};

export const DEFAULT_STATE: PluginState = {
  books: {},
  progress: {},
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
    }
  | { type: 'chapterText'; chapterIndex: number; text: string; scrollRatio?: number }
  | { type: 'stateUpdated'; state: PluginState }
  | { type: 'error'; message: string };

export type WebToExtMsg =
  | { type: 'ready' }
  | { type: 'importBook' }
  | { type: 'openBook'; bookId: string }
  | { type: 'loadChapter'; bookId: string; chapterIndex: number }
  | {
      type: 'saveProgress';
      bookId: string;
      chapterIndex: number;
      scrollRatio: number;
    }
  | { type: 'updateSettings'; settings: Partial<Settings> }
  | { type: 'deleteBook'; bookId: string };
