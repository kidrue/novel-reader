import * as vscode from 'vscode';
import { NovelReaderProvider } from './novelReaderProvider';
import { StorageService } from './services/storageService';

export function activate(context: vscode.ExtensionContext): void {
  const storage = new StorageService(context.globalState);
  const provider = new NovelReaderProvider(context, storage);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(NovelReaderProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );
}

export function deactivate(): void {
  // No-op. All persistence flushes synchronously via globalState.update awaits in handlers.
}
