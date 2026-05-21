import type {
  BookMeta,
  ExtToWebMsg,
  PluginState,
  ReadProgress,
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
let currentBook: BookMeta | null = null;
let currentChapterIndex = 0;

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

function renderChapterContent(text: string, scrollRatio: number): void {
  if (!currentBook) return;
  const container = $('#reader-content');
  const chapter = currentBook.chapters[currentChapterIndex];
  const heading = chapter ? chapter.title : '';

  container.innerHTML = '';
  if (heading) {
    const h = document.createElement('h2');
    h.className = 'chapter-heading';
    h.textContent = heading;
    container.appendChild(h);
  }

  // Split by blank lines into paragraphs; preserve indentation via CSS text-indent.
  const paragraphs = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== heading);

  for (const p of paragraphs) {
    const el = document.createElement('p');
    el.textContent = p;
    container.appendChild(el);
  }

  // Restore scroll position after layout.
  requestAnimationFrame(() => {
    const max = container.scrollHeight - container.clientHeight;
    container.scrollTop = Math.max(0, Math.floor(max * scrollRatio));
  });
}

function renderReaderHeader(): void {
  if (!currentBook) return;
  $('#reader-title').textContent = currentBook.title;
  const select = $<HTMLSelectElement>('#chapter-select');
  select.innerHTML = '';
  currentBook.chapters.forEach((ch, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `${i + 1}. ${ch.title}`;
    select.appendChild(opt);
  });
  select.value = String(currentChapterIndex);
}

// ---------- Event handlers ----------

function bindUi(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab!));
  });

  $('#btn-import').addEventListener('click', () => send({ type: 'importBook' }));

  $('#btn-prev').addEventListener('click', () => {
    if (!currentBook) return;
    if (currentChapterIndex > 0) {
      send({
        type: 'loadChapter',
        bookId: currentBook.id,
        chapterIndex: currentChapterIndex - 1
      });
    } else {
      toast('已是第一章');
    }
  });

  $('#btn-next').addEventListener('click', () => {
    if (!currentBook) return;
    if (currentChapterIndex < currentBook.chapters.length - 1) {
      send({
        type: 'loadChapter',
        bookId: currentBook.id,
        chapterIndex: currentChapterIndex + 1
      });
    } else {
      toast('已是最后一章');
    }
  });

  $<HTMLSelectElement>('#chapter-select').addEventListener('change', (e) => {
    if (!currentBook) return;
    const idx = parseInt((e.target as HTMLSelectElement).value, 10);
    send({ type: 'loadChapter', bookId: currentBook.id, chapterIndex: idx });
  });

  // Throttle scroll progress.
  const saveScroll = debounce(() => {
    if (!currentBook) return;
    const el = $('#reader-content');
    const max = el.scrollHeight - el.clientHeight;
    const ratio = max > 0 ? el.scrollTop / max : 0;
    send({
      type: 'saveProgress',
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      scrollRatio: Math.max(0, Math.min(1, ratio))
    });
  }, 400);
  $('#reader-content').addEventListener('scroll', saveScroll);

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
  // Auto-restore last reading session.
  if (s.currentBookId && s.books[s.currentBookId]) {
    send({ type: 'openBook', bookId: s.currentBookId });
  }
}

function handleBookOpened(
  book: BookMeta,
  chapterIndex: number,
  chapterText: string,
  progress: ReadProgress
): void {
  currentBook = book;
  currentChapterIndex = chapterIndex;
  renderReaderHeader();
  renderChapterContent(chapterText, progress.scrollRatio);
  switchTab('reader');
}

function handleChapterText(chapterIndex: number, text: string, scrollRatio: number): void {
  currentChapterIndex = chapterIndex;
  const select = $<HTMLSelectElement>('#chapter-select');
  if (select) select.value = String(chapterIndex);
  renderChapterContent(text, scrollRatio);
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
    case 'bookOpened':
      handleBookOpened(msg.book, msg.chapterIndex, msg.chapterText, msg.progress);
      break;
    case 'chapterText':
      handleChapterText(msg.chapterIndex, msg.text, msg.scrollRatio ?? 0);
      break;
    case 'error':
      toast(msg.message);
      break;
  }
});

bindUi();
send({ type: 'ready' });
