import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ExtToWebMsg, WebToExtMsg } from './types';
import { importBook, pickTxtFile, clearDecodedCache } from './services/bookService';
import { StorageService } from './services/storageService';
import { NovelReaderPanel } from './novelReaderPanel';

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

export class NovelReaderProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'novelReader.view';

  private view?: vscode.WebviewView;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly storage: StorageService,
    private readonly readerPanel: NovelReaderPanel
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'out')]
    };

    webviewView.webview.html = this.buildHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: WebToExtMsg) => this.handleMessage(msg));
  }

  private postMessage(msg: ExtToWebMsg): void {
    this.view?.webview.postMessage(msg);
  }

  private getUserChapterRegex(): string | undefined {
    const cfg = vscode.workspace.getConfiguration('novelReader');
    const raw = cfg.get<string>('chapterRegex', '');
    return raw && raw.trim().length > 0 ? raw : undefined;
  }

  private getMaxFileSizeMB(): number {
    return vscode.workspace.getConfiguration('novelReader').get<number>('maxFileSizeMB', 50);
  }

  private async handleMessage(msg: WebToExtMsg): Promise<void> {
    try {
      switch (msg.type) {
        case 'ready':
          this.postMessage({ type: 'init', state: this.storage.getState() });
          break;

        case 'importBook': {
          const uris = await pickTxtFile();
          if (!uris || uris.length === 0) return;
          const filePath = uris[0].fsPath;
          const book = await importBook(filePath, this.getUserChapterRegex(), this.getMaxFileSizeMB());
          await this.storage.upsertBook(book);
          this.postMessage({ type: 'stateUpdated', state: this.storage.getState() });
          break;
        }

        case 'openBook': {
          await this.readerPanel.openBook(msg.bookId);
          break;
        }

        case 'saveProgress':
          await this.storage.saveProgress(msg.bookId, {
            chapterIndex: msg.chapterIndex,
            scrollRatio: msg.scrollRatio
          });
          break;

        case 'updateSettings':
          await this.storage.updateSettings(msg.settings);
          this.readerPanel.postSettings(this.storage.getState().settings);
          break;

        case 'deleteBook': {
          const book = this.storage.getBook(msg.bookId);
          if (book) clearDecodedCache(book.path);
          await this.storage.deleteBook(msg.bookId);
          this.postMessage({ type: 'stateUpdated', state: this.storage.getState() });
          break;
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'error', message });
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const outDir = vscode.Uri.joinPath(this.context.extensionUri, 'out');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(outDir, 'webview.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(outDir, 'webview.css'));
    const nonce = getNonce();

    const htmlPath = path.join(this.context.extensionPath, 'out', 'webview.html');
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
      .replace(/{{SCRIPT_URI}}/g, scriptUri.toString());

    return html;
  }
}
