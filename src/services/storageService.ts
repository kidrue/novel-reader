import * as vscode from 'vscode';
import {
  BookMeta,
  Bookmark,
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  PluginState,
  ReadProgress,
  Settings
} from '../types';

const STATE_KEY = 'novelReader.state';

export class StorageService {
  private state: PluginState;

  constructor(private readonly memento: vscode.Memento) {
    const raw = memento.get<PluginState>(STATE_KEY);
    this.state = this.normalize(raw);
  }

  private normalize(raw: PluginState | undefined): PluginState {
    if (!raw) {
      return { ...DEFAULT_STATE, bookmarks: {}, settings: { ...DEFAULT_SETTINGS } };
    }
    return {
      books: raw.books ?? {},
      progress: raw.progress ?? {},
      bookmarks: raw.bookmarks ?? {},
      currentBookId: raw.currentBookId ?? null,
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) }
    };
  }

  getState(): PluginState {
    return this.state;
  }

  private async persist(): Promise<void> {
    await this.memento.update(STATE_KEY, this.state);
  }

  async upsertBook(book: BookMeta): Promise<void> {
    this.state.books[book.id] = book;
    await this.persist();
  }

  async deleteBook(bookId: string): Promise<void> {
    delete this.state.books[bookId];
    delete this.state.progress[bookId];
    delete this.state.bookmarks[bookId];
    if (this.state.currentBookId === bookId) {
      this.state.currentBookId = null;
    }
    await this.persist();
  }

  getBook(bookId: string): BookMeta | undefined {
    return this.state.books[bookId];
  }

  async setCurrentBook(bookId: string | null): Promise<void> {
    this.state.currentBookId = bookId;
    if (bookId && this.state.books[bookId]) {
      this.state.books[bookId].lastReadAt = Date.now();
    }
    await this.persist();
  }

  async saveProgress(bookId: string, progress: ReadProgress): Promise<void> {
    this.state.progress[bookId] = progress;
    if (this.state.books[bookId]) {
      this.state.books[bookId].lastReadAt = Date.now();
    }
    await this.persist();
  }

  getProgress(bookId: string): ReadProgress {
    return this.state.progress[bookId] ?? { chapterIndex: 0, scrollRatio: 0 };
  }

  async updateSettings(partial: Partial<Settings>): Promise<void> {
    this.state.settings = { ...this.state.settings, ...partial };
    await this.persist();
  }

  getBookmarks(bookId: string): Bookmark[] {
    return this.state.bookmarks[bookId] ?? [];
  }

  async addBookmark(bookId: string, bookmark: Bookmark): Promise<Bookmark[]> {
    const list = this.state.bookmarks[bookId] ?? [];
    list.push(bookmark);
    // Keep ordered by reading position for a sensible list.
    list.sort((a, b) =>
      a.chapterIndex - b.chapterIndex || a.scrollRatio - b.scrollRatio
    );
    this.state.bookmarks[bookId] = list;
    await this.persist();
    return list;
  }

  async deleteBookmark(bookId: string, bookmarkId: string): Promise<Bookmark[]> {
    const list = (this.state.bookmarks[bookId] ?? []).filter((b) => b.id !== bookmarkId);
    this.state.bookmarks[bookId] = list;
    await this.persist();
    return list;
  }
}
