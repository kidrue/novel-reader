import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { BookMeta, ExtToWebMsg, Settings, WebToExtMsg } from './types';
import { loadChapterText, reparseBook } from './services/bookService';
import { CHAPTERS_VERSION } from './services/chapterParser';
import { StorageService } from './services/storageService';

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

type PanelInitPayload = Extract<ExtToWebMsg, { type: 'panelInit' }>;

export class NovelReaderPanel {
  public static readonly viewType = 'novelReader.readerPanel';

  private panel: vscode.WebviewPanel | undefined;
  private pendingInit: PanelInitPayload | undefined;
  public currentBookId: string | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly storage: StorageService
  ) {}

  async openBook(bookId: string): Promise<void> {
    let book = this.storage.getBook(bookId);
    if (!book) return;

    // Heal books parsed by an older chapter parser (e.g. duplicate 目录 entries)
    // in place, preserving the reading position and the shelf entry/progress.
    book = await this.ensureChaptersUpToDate(book);

    this.currentBookId = bookId;
    await this.storage.setCurrentBook(bookId);

    const progress = this.storage.getProgress(bookId);
    const chapterIndex = Math.min(progress.chapterIndex, book.chapters.length - 1);
    const chapterText = await loadChapterText(book, chapterIndex);
    const settings = this.storage.getState().settings;

    this.pendingInit = {
      type: 'panelInit',
      book,
      chapterIndex,
      chapterText,
      progress: { chapterIndex, scrollRatio: progress.scrollRatio },
      settings
    };

    const panelExisted = !!this.panel;
    this.createOrRevealPanel(book.title);

    // If panel was already alive, post init immediately (no panelReady will fire).
    if (panelExisted && this.panel) {
      this.panel.webview.postMessage(this.pendingInit);
      this.pendingInit = undefined;
    }
  }

  private async ensureChaptersUpToDate(book: BookMeta): Promise<BookMeta> {
    if ((book.chaptersVersion ?? 1) >= CHAPTERS_VERSION) return book;

    try {
      const progress = this.storage.getProgress(book.id);
      const oldStart = book.chapters[progress.chapterIndex]?.start ?? 0;

      // Re-detect encoding (fixes 乱码 from a bad earlier guess) and re-parse.
      const { encoding, chapters: newChapters } = await reparseBook(
        book,
        this.getUserChapterRegex()
      );
      if (newChapters.length === 0) return book;

      const updated = {
        ...book,
        encoding,
        chapters: newChapters,
        chaptersVersion: CHAPTERS_VERSION
      };
      await this.storage.upsertBook(updated);

      // Remap progress to the chapter that contains the previous offset.
      let newIndex = 0;
      for (let i = 0; i < newChapters.length; i++) {
        if (newChapters[i].start <= oldStart) newIndex = i;
        else break;
      }
      if (newIndex !== progress.chapterIndex) {
        await this.storage.saveProgress(book.id, {
          chapterIndex: newIndex,
          scrollRatio: progress.scrollRatio
        });
      }
      return updated;
    } catch {
      // Best-effort; fall back to the stored book on any failure.
      return book;
    }
  }

  private getUserChapterRegex(): string | undefined {
    const cfg = vscode.workspace.getConfiguration('novelReader');
    const raw = cfg.get<string>('chapterRegex', '');
    return raw && raw.trim().length > 0 ? raw : undefined;
  }

  postSettings(settings: Settings): void {
    if (!this.panel) return;
    const msg: ExtToWebMsg = { type: 'settingsUpdated', settings };
    this.panel.webview.postMessage(msg);
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
    this.currentBookId = undefined;
    this.pendingInit = undefined;
  }

  private createOrRevealPanel(title: string): void {
    if (this.panel) {
      this.panel.title = title;
      this.panel.reveal(vscode.ViewColumn.Beside);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      NovelReaderPanel.viewType,
      title,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'out')]
      }
    );

    this.panel.webview.html = this.buildHtml(this.panel.webview);
    this.panel.webview.onDidReceiveMessage((msg: WebToExtMsg) => this.handleMessage(msg));
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.currentBookId = undefined;
      this.pendingInit = undefined;
    });
  }

  private async handleMessage(msg: WebToExtMsg): Promise<void> {
    try {
      switch (msg.type) {
        case 'panelReady':
          if (this.pendingInit && this.panel) {
            this.panel.webview.postMessage(this.pendingInit);
            this.pendingInit = undefined;
          }
          break;

        case 'panelLoadChapter': {
          const book = this.storage.getBook(msg.bookId);
          if (!book || !this.panel) return;
          const text = await loadChapterText(book, msg.chapterIndex);
          await this.storage.saveProgress(book.id, { chapterIndex: msg.chapterIndex, scrollRatio: 0 });
          const reply: ExtToWebMsg = {
            type: 'chapterText',
            chapterIndex: msg.chapterIndex,
            text,
            scrollRatio: 0
          };
          this.panel.webview.postMessage(reply);
          break;
        }

        case 'saveProgress':
          await this.storage.saveProgress(msg.bookId, {
            chapterIndex: msg.chapterIndex,
            scrollRatio: msg.scrollRatio
          });
          break;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (this.panel) {
        const errMsg: ExtToWebMsg = { type: 'error', message };
        this.panel.webview.postMessage(errMsg);
      }
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const outDir = vscode.Uri.joinPath(this.context.extensionUri, 'out');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(outDir, 'panel.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(outDir, 'webview.css'));
    const nonce = getNonce();

    const htmlPath = path.join(this.context.extensionPath, 'out', 'panel.html');
    let html = fs.readFileSync(htmlPath, 'utf-8');

    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`
    ].join('; ');

    html = html
      .replace(/{{CSP}}/g, csp)
      .replace(/{{NONCE}}/g, nonce)
      .replace(/{{STYLE_URI}}/g, styleUri.toString())
      .replace(/{{PANEL_SCRIPT_URI}}/g, scriptUri.toString());

    return html;
  }
}
