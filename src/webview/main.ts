import type {
  BookMeta,
  Bookmark,
  ExtToWebMsg,
  PluginState,
  ReadingWidth,
  ReadProgress,
  SearchHit,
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
let currentBookmarks: Bookmark[] = [];
let currentScrollRatio = 0;

const READING_WIDTHS: Record<ReadingWidth, string> = {
  narrow: '32em',
  medium: '46em',
  wide: '100%'
};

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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Whole-book reading position as 0~100, estimated from chapter character offsets
// plus the in-chapter scroll ratio.
function bookProgressPercent(book: BookMeta, progress?: ReadProgress): number {
  const chapters = book.chapters;
  if (chapters.length === 0) return 0;
  const total = chapters[chapters.length - 1].end;
  if (total <= 0) return 0;
  const idx = Math.min(progress?.chapterIndex ?? 0, chapters.length - 1);
  const ch = chapters[idx];
  const within = (ch.end - ch.start) * (progress?.scrollRatio ?? 0);
  return Math.max(0, Math.min(100, Math.round(((ch.start + within) / total) * 100)));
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
  const root = document.documentElement;
  document.body.dataset.theme = settings.theme;
  root.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
  root.style.setProperty(
    '--reader-font',
    settings.fontFamily && settings.fontFamily.trim().length > 0
      ? settings.fontFamily
      : 'var(--vscode-font-family, sans-serif)'
  );
  root.style.setProperty('--reader-line-height', String(settings.lineHeight));
  root.style.setProperty('--reader-para-gap', `${settings.paragraphSpacing}em`);
  root.style.setProperty('--reader-max-width', READING_WIDTHS[settings.readingWidth] ?? '100%');

  // Sync settings UI controls.
  const fontSizeEl = $<HTMLInputElement>('#font-size');
  const fontSizeVal = $('#font-size-val');
  const fontFamilyEl = $<HTMLInputElement>('#font-family');
  if (fontSizeEl) fontSizeEl.value = String(settings.fontSize);
  if (fontSizeVal) fontSizeVal.textContent = String(settings.fontSize);
  if (fontFamilyEl) fontFamilyEl.value = settings.fontFamily || '';

  const lineHeightEl = $<HTMLInputElement>('#line-height');
  const lineHeightVal = $('#line-height-val');
  if (lineHeightEl) lineHeightEl.value = String(settings.lineHeight);
  if (lineHeightVal) lineHeightVal.textContent = String(settings.lineHeight);

  const paraEl = $<HTMLInputElement>('#para-spacing');
  const paraVal = $('#para-spacing-val');
  if (paraEl) paraEl.value = String(settings.paragraphSpacing);
  if (paraVal) paraVal.textContent = String(settings.paragraphSpacing);

  document.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeValue === settings.theme);
  });
  document.querySelectorAll<HTMLButtonElement>('.width-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.widthValue === settings.readingWidth);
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
    const percent = bookProgressPercent(book, progress);
    const chapterText = progress
      ? `第 ${progress.chapterIndex + 1}/${book.chapters.length} 章 · ${percent}%`
      : `${book.chapters.length} 章`;
    meta.textContent = `${chapterText} · ${book.encoding} · ${formatTime(book.lastReadAt)}`;
    info.addEventListener('click', () => send({ type: 'openBook', bookId: book.id }));

    const actions = document.createElement('div');
    actions.className = 'book-actions';

    const rescan = document.createElement('button');
    rescan.textContent = '重扫';
    rescan.title = '用当前章节正则重新解析目录';
    rescan.addEventListener('click', (e) => {
      e.stopPropagation();
      send({ type: 'rescanChapters', bookId: book.id });
      toast('已按当前规则重新扫描章节');
    });

    const del = document.createElement('button');
    del.textContent = '删除';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (confirm(`确定从书架移除「${book.title}」？阅读进度与书签将一并清除。`)) {
        send({ type: 'deleteBook', bookId: book.id });
      }
    });
    actions.appendChild(rescan);
    actions.appendChild(del);

    li.appendChild(info);
    li.appendChild(actions);
    list.appendChild(li);
  }
}

function highlightInto(el: HTMLElement, textValue: string, keyword: string): void {
  if (!keyword) {
    el.textContent = textValue;
    return;
  }
  const lower = textValue.toLowerCase();
  const needle = keyword.toLowerCase();
  let html = '';
  let from = 0;
  let idx = lower.indexOf(needle, from);
  while (idx !== -1) {
    html += escapeHtml(textValue.slice(from, idx));
    html += `<mark>${escapeHtml(textValue.slice(idx, idx + keyword.length))}</mark>`;
    from = idx + keyword.length;
    idx = lower.indexOf(needle, from);
  }
  html += escapeHtml(textValue.slice(from));
  el.innerHTML = html;
}

function renderChapterContent(text: string, scrollRatio: number, highlight?: string): void {
  if (!currentBook) return;
  const container = $('#reader-content');
  const chapter = currentBook.chapters[currentChapterIndex];
  const heading = chapter ? chapter.title : '';
  const keyword = highlight && highlight.trim().length > 0 ? highlight.trim() : '';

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
    highlightInto(el, p, keyword);
    container.appendChild(el);
  }

  currentScrollRatio = scrollRatio;
  renderProgress();
  updateBookmarkButton();

  // After layout: scroll to first highlight if searching, else restore position.
  requestAnimationFrame(() => {
    const firstMark = keyword ? container.querySelector('mark') : null;
    if (firstMark) {
      (firstMark as HTMLElement).scrollIntoView({ block: 'center' });
    } else {
      const max = container.scrollHeight - container.clientHeight;
      container.scrollTop = Math.max(0, Math.floor(max * scrollRatio));
    }
  });
}

function renderProgress(): void {
  if (!currentBook) return;
  const el = $('#reader-progress');
  const total = currentBook.chapters.length;
  const percent = bookProgressPercent(currentBook, {
    chapterIndex: currentChapterIndex,
    scrollRatio: currentScrollRatio
  });
  el.textContent = `第 ${currentChapterIndex + 1}/${total} 章 · 全书 ${percent}%`;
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

// ---------- Bookmarks & search panel ----------

function updateBookmarkButton(): void {
  const btn = $('#btn-bookmark');
  const marked = currentBookmarks.some(
    (b) => b.chapterIndex === currentChapterIndex && Math.abs(b.scrollRatio - currentScrollRatio) < 0.02
  );
  btn.classList.toggle('marked', marked);
  btn.textContent = marked ? '★' : '☆';
}

function renderBookmarks(): void {
  const list = $('#bookmark-list');
  const empty = $('#bookmark-empty');
  list.innerHTML = '';
  if (currentBookmarks.length === 0) {
    empty.classList.remove('hidden');
    (empty as HTMLElement).style.display = 'block';
    return;
  }
  (empty as HTMLElement).style.display = 'none';

  for (const bm of currentBookmarks) {
    const li = document.createElement('li');
    li.className = 'bookmark-item';

    const row = document.createElement('div');
    row.className = 'bm-row';
    const title = document.createElement('span');
    title.className = 'bm-title';
    title.textContent = `${bm.chapterIndex + 1}. ${bm.chapterTitle}`;
    const del = document.createElement('button');
    del.className = 'bm-del';
    del.textContent = '×';
    del.title = '删除书签';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!currentBook) return;
      send({ type: 'deleteBookmark', bookId: currentBook.id, bookmarkId: bm.id });
    });
    row.appendChild(title);
    row.appendChild(del);

    const excerpt = document.createElement('div');
    excerpt.className = 'bm-excerpt';
    excerpt.textContent = bm.excerpt || '（无摘录）';

    li.appendChild(row);
    li.appendChild(excerpt);
    li.addEventListener('click', () => {
      if (!currentBook) return;
      send({ type: 'jumpBookmark', bookId: currentBook.id, bookmarkId: bm.id });
    });
    list.appendChild(li);
  }
}

function renderSearchResults(keyword: string, hits: SearchHit[]): void {
  const meta = $('#search-meta');
  const list = $('#search-list');
  list.innerHTML = '';
  meta.textContent = hits.length === 0
    ? `未找到「${keyword}」`
    : `找到 ${hits.length} 处${hits.length >= 200 ? '（已截断至 200）' : ''}`;

  for (const hit of hits) {
    const li = document.createElement('li');
    li.className = 'search-item';

    const title = document.createElement('div');
    title.className = 'se-title';
    title.textContent = `${hit.chapterIndex + 1}. ${hit.chapterTitle}`;

    const snippet = document.createElement('div');
    snippet.className = 'se-snippet';
    highlightInto(snippet, hit.snippet, keyword);

    li.appendChild(title);
    li.appendChild(snippet);
    li.addEventListener('click', () => {
      if (!currentBook) return;
      send({
        type: 'loadChapter',
        bookId: currentBook.id,
        chapterIndex: hit.chapterIndex,
        highlight: keyword
      });
    });
    list.appendChild(li);
  }
}

function togglePanel(force?: boolean): void {
  const panel = $('#reader-panel');
  const show = force ?? panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !show);
}

function switchPanel(which: string): void {
  document.querySelectorAll<HTMLButtonElement>('.panel-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.panel === which);
  });
  document.querySelectorAll<HTMLElement>('.panel-body').forEach((body) => {
    body.classList.toggle('hidden', body.dataset.panelBody !== which);
  });
}

// ---------- Event handlers ----------

// Grab a short excerpt from the paragraph currently at the top of the viewport,
// used as the human-readable label for a bookmark.
function firstVisibleExcerpt(): string {
  const container = $('#reader-content');
  const top = container.getBoundingClientRect().top;
  const paras = container.querySelectorAll('p');
  for (const p of Array.from(paras)) {
    const rect = (p as HTMLElement).getBoundingClientRect();
    if (rect.bottom >= top + 4) {
      return (p.textContent || '').slice(0, 60).trim();
    }
  }
  const first = paras[0];
  return first ? (first.textContent || '').slice(0, 60).trim() : '';
}

function isReaderActive(): boolean {
  const view = document.querySelector<HTMLElement>('.view[data-view="reader"]');
  return !!view && !view.classList.contains('hidden');
}

function onKeydown(e: KeyboardEvent): void {
  if (!isReaderActive() || !currentBook) return;
  const target = e.target as HTMLElement;
  // Ignore while typing in inputs/select.
  if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;

  const container = $('#reader-content');
  switch (e.key) {
    case 'ArrowLeft':
    case 'PageUp':
      e.preventDefault();
      $('#btn-prev').click();
      break;
    case 'ArrowRight':
    case 'PageDown':
      e.preventDefault();
      $('#btn-next').click();
      break;
    case ' ': // Space: page down within chapter.
      e.preventDefault();
      container.scrollBy({ top: container.clientHeight * 0.9, behavior: 'smooth' });
      break;
    case 'j':
      container.scrollBy({ top: 60, behavior: 'auto' });
      break;
    case 'k':
      container.scrollBy({ top: -60, behavior: 'auto' });
      break;
  }
}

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

  // Throttle scroll progress persistence; update UI live.
  const saveScroll = debounce(() => {
    if (!currentBook) return;
    send({
      type: 'saveProgress',
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      scrollRatio: currentScrollRatio
    });
  }, 400);
  $('#reader-content').addEventListener('scroll', () => {
    const el = $('#reader-content');
    const max = el.scrollHeight - el.clientHeight;
    const ratio = max > 0 ? el.scrollTop / max : 0;
    currentScrollRatio = Math.max(0, Math.min(1, ratio));
    renderProgress();
    updateBookmarkButton();
    if (currentBook) saveScroll();
  });

  // Bookmark: capture current chapter + scroll position with a short excerpt.
  $('#btn-bookmark').addEventListener('click', () => {
    if (!currentBook) return;
    const excerpt = firstVisibleExcerpt();
    send({
      type: 'addBookmark',
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      scrollRatio: currentScrollRatio,
      excerpt
    });
    toast('已添加书签');
  });

  // Panel toggle + tabs.
  $('#btn-toggle-panel').addEventListener('click', () => togglePanel());
  document.querySelectorAll<HTMLButtonElement>('.panel-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchPanel(btn.dataset.panel!));
  });

  // Search.
  const runSearch = () => {
    if (!currentBook) return;
    const kw = $<HTMLInputElement>('#search-input').value.trim();
    if (kw.length === 0) {
      toast('请输入搜索内容');
      return;
    }
    send({ type: 'searchBook', bookId: currentBook.id, keyword: kw });
  };
  $('#btn-search').addEventListener('click', runSearch);
  $<HTMLInputElement>('#search-input').addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') runSearch();
  });

  // Reading width.
  document.querySelectorAll<HTMLButtonElement>('.width-card').forEach((card) => {
    card.addEventListener('click', () => {
      if (!state) return;
      const width = card.dataset.widthValue as ReadingWidth;
      state.settings.readingWidth = width;
      applySettings(state.settings);
      send({ type: 'updateSettings', settings: { readingWidth: width } });
    });
  });

  // Line height.
  $<HTMLInputElement>('#line-height').addEventListener('input', (e) => {
    if (!state) return;
    const v = parseFloat((e.target as HTMLInputElement).value);
    state.settings.lineHeight = v;
    applySettings(state.settings);
  });
  $<HTMLInputElement>('#line-height').addEventListener('change', (e) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    send({ type: 'updateSettings', settings: { lineHeight: v } });
  });

  // Paragraph spacing.
  $<HTMLInputElement>('#para-spacing').addEventListener('input', (e) => {
    if (!state) return;
    const v = parseFloat((e.target as HTMLInputElement).value);
    state.settings.paragraphSpacing = v;
    applySettings(state.settings);
  });
  $<HTMLInputElement>('#para-spacing').addEventListener('change', (e) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    send({ type: 'updateSettings', settings: { paragraphSpacing: v } });
  });

  // Keyboard shortcuts (active only while reading).
  document.addEventListener('keydown', onKeydown);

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
  progress: ReadProgress,
  bookmarks: Bookmark[]
): void {
  currentBook = book;
  currentChapterIndex = chapterIndex;
  currentBookmarks = bookmarks;
  togglePanel(false);
  renderReaderHeader();
  renderBookmarks();
  renderChapterContent(chapterText, progress.scrollRatio);
  switchTab('reader');
}

function handleChapterText(
  chapterIndex: number,
  text: string,
  scrollRatio: number,
  highlight?: string
): void {
  currentChapterIndex = chapterIndex;
  const select = $<HTMLSelectElement>('#chapter-select');
  if (select) select.value = String(chapterIndex);
  renderChapterContent(text, scrollRatio, highlight);
}

window.addEventListener('message', (event) => {
  const msg = event.data as ExtToWebMsg;
  switch (msg.type) {
    case 'init':
      handleInit(msg.state);
      break;
    case 'stateUpdated':
      state = msg.state;
      // Keep the open book's chapter list in sync (e.g. after a rescan).
      if (currentBook && state.books[currentBook.id]) {
        currentBook = state.books[currentBook.id];
        currentChapterIndex = Math.min(currentChapterIndex, currentBook.chapters.length - 1);
        currentBookmarks = state.bookmarks[currentBook.id] ?? currentBookmarks;
        renderReaderHeader();
        renderProgress();
      }
      renderShelf();
      break;
    case 'bookOpened':
      handleBookOpened(msg.book, msg.chapterIndex, msg.chapterText, msg.progress, msg.bookmarks);
      break;
    case 'chapterText':
      handleChapterText(msg.chapterIndex, msg.text, msg.scrollRatio ?? 0, msg.highlight);
      break;
    case 'bookmarksUpdated':
      if (currentBook && msg.bookId === currentBook.id) {
        currentBookmarks = msg.bookmarks;
        renderBookmarks();
        updateBookmarkButton();
      }
      break;
    case 'searchResults':
      renderSearchResults(msg.keyword, msg.hits);
      break;
    case 'error':
      toast(msg.message);
      break;
  }
});

bindUi();
send({ type: 'ready' });
