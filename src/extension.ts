import * as vscode from 'vscode';
import { NovelReaderProvider } from './novelReaderProvider';
import { NovelReaderPanel } from './novelReaderPanel';
import { StorageService } from './services/storageService';

export function activate(context: vscode.ExtensionContext): void {
  const storage = new StorageService(context.globalState);
  const readerPanel = new NovelReaderPanel(context, storage);
  const provider = new NovelReaderProvider(context, storage, readerPanel);

  context.subscriptions.push(
    { dispose: () => readerPanel.dispose() },
    vscode.window.registerWebviewViewProvider(NovelReaderProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );
}

export function deactivate(): void {
  // No-op. All persistence flushes synchronously via globalState.update awaits in handlers.
}
