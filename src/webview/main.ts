import type {
  ExtToWebMsg,
  PluginState,
  Settings,
  ThemeName,
  WebToExtMsg
} from '../types';

interface VSCodeApi {
  postMessage(msg: WebToExtMsg): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VSCodeApi;
const vscode = acquireVsCodeApi();

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T =>
  document.querySelector(sel) as T;

let state: PluginState | null = null;

// ---------- Utilities ----------

function send(msg: WebToExtMsg): void {
  vscode.postMessage(msg);
}

function toast(text: string): void {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  window.setTimeout(() => el.classList.remove('show'), 1800);
}

function debounce<T extends (...args: never[]) => void>(fn: T, wait: number): T {
  let timer: number | undefined;
  return ((...args: never[]) => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  }) as T;
}

function formatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------- Tab switching ----------

function switchTab(tab: string): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll<HTMLElement>('.view').forEach((view) => {
    view.classList.toggle('hidden', view.dataset.view !== tab);
  });
}

// ---------- Rendering ----------

function applySettings(settings: Settings): void {
  document.body.dataset.theme = settings.theme;
  document.documentElement.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
  document.documentElement.style.setProperty(
    '--reader-font',
    settings.fontFamily && settings.fontFamily.trim().length > 0
      ? settings.fontFamily
      : 'var(--vscode-font-family, sans-serif)'
  );

  // Sync settings UI controls.
  const fontSizeEl = $<HTMLInputElement>('#font-size');
  const fontSizeVal = $('#font-size-val');
  const fontFamilyEl = $<HTMLInputElement>('#font-family');
  if (fontSizeEl) fontSizeEl.value = String(settings.fontSize);
  if (fontSizeVal) fontSizeVal.textContent = String(settings.fontSize);
  if (fontFamilyEl) fontFamilyEl.value = settings.fontFamily || '';

  document.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeValue === settings.theme);
  });
}

function renderShelf(): void {
  if (!state) return;
  const list = $('#book-list');
  const empty = $('#shelf-empty');
  list.innerHTML = '';
  const books = Object.values(state.books).sort((a, b) => b.lastReadAt - a.lastReadAt);

  if (books.length === 0) {
    empty.classList.remove('hidden');
    (empty as HTMLElement).style.display = 'flex';
    return;
  }
  (empty as HTMLElement).style.display = 'none';

  for (const book of books) {
    const li = document.createElement('li');
    li.className = 'book-item';

    const info = document.createElement('div');
    info.className = 'book-info';
    info.innerHTML = `
      <div class="book-title"></div>
      <div class="book-meta"></div>
    `;
    (info.querySelector('.book-title') as HTMLElement).textContent = book.title;
    const meta = info.querySelector('.book-meta') as HTMLElement;
    const progress = state.progress[book.id];
    const chapterText = progress
      ? `第 ${progress.chapterIndex + 1}/${book.chapters.length} 章`
      : `${book.chapters.length} 章`;
    meta.textContent = `${chapterText} · ${book.encoding} · ${formatTime(book.lastReadAt)}`;
    info.addEventListener('click', () => send({ type: 'openBook', bookId: book.id }));

    const actions = document.createElement('div');
    actions.className = 'book-actions';
    const del = document.createElement('button');
    del.textContent = '删除';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (confirm(`确定从书架移除「${book.title}」？阅读进度将一并清除。`)) {
        send({ type: 'deleteBook', bookId: book.id });
      }
    });
    actions.appendChild(del);

    li.appendChild(info);
    li.appendChild(actions);
    list.appendChild(li);
  }
}

// ---------- Event handlers ----------

function bindUi(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab!));
  });

  $('#btn-import').addEventListener('click', () => send({ type: 'importBook' }));

  // Settings: theme cards.
  document.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      const theme = card.dataset.themeValue as ThemeName;
      if (!state) return;
      state.settings.theme = theme;
      applySettings(state.settings);
      send({ type: 'updateSettings', settings: { theme } });
    });
  });

  // Settings: font size.
  $<HTMLInputElement>('#font-size').addEventListener('input', (e) => {
    if (!state) return;
    const size = parseInt((e.target as HTMLInputElement).value, 10);
    state.settings.fontSize = size;
    applySettings(state.settings);
  });
  $<HTMLInputElement>('#font-size').addEventListener('change', (e) => {
    const size = parseInt((e.target as HTMLInputElement).value, 10);
    send({ type: 'updateSettings', settings: { fontSize: size } });
  });

  // Settings: font family.
  const fontFamilyEl = $<HTMLInputElement>('#font-family');
  const saveFont = debounce(() => {
    send({ type: 'updateSettings', settings: { fontFamily: fontFamilyEl.value } });
  }, 400);
  fontFamilyEl.addEventListener('input', () => {
    if (!state) return;
    state.settings.fontFamily = fontFamilyEl.value;
    applySettings(state.settings);
    saveFont();
  });
}

// ---------- Message handling ----------

function handleInit(s: PluginState): void {
  state = s;
  applySettings(s.settings);
  renderShelf();
  // Auto-restore last reading session by opening the reader panel on the side.
  if (s.currentBookId && s.books[s.currentBookId]) {
    send({ type: 'openBook', bookId: s.currentBookId });
  }
}

window.addEventListener('message', (event) => {
  const msg = event.data as ExtToWebMsg;
  switch (msg.type) {
    case 'init':
      handleInit(msg.state);
      break;
    case 'stateUpdated':
      state = msg.state;
      renderShelf();
      break;
    case 'error':
      toast(msg.message);
      break;
  }
});

bindUi();
send({ type: 'ready' });
