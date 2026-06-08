import type {
  BookMeta,
  ExtToWebMsg,
  Settings,
  WebToExtMsg
} from '../types';

interface VSCodeApi {
  postMessage(msg: WebToExtMsg): void;
}

declare function acquireVsCodeApi(): VSCodeApi;
const vscode = acquireVsCodeApi();

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T =>
  document.querySelector(sel) as T;

let currentBook: BookMeta | null = null;
let currentChapterIndex = 0;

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

function applySettings(settings: Settings): void {
  document.body.dataset.theme = settings.theme;
  document.documentElement.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
  document.documentElement.style.setProperty(
    '--reader-font',
    settings.fontFamily && settings.fontFamily.trim().length > 0
      ? settings.fontFamily
      : 'var(--vscode-font-family, sans-serif)'
  );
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

function showLoading(): void {
  const container = $('#reader-content');
  container.innerHTML = '<p class="placeholder">正在加载…</p>';
}

// Bumped on every render so an in-flight chunked render of a previous chapter
// stops appending once a newer chapter starts rendering.
let renderToken = 0;

function renderChapterContent(text: string, scrollRatio: number): void {
  if (!currentBook) return;
  const container = $('#reader-content');
  const chapter = currentBook.chapters[currentChapterIndex];
  const heading = chapter ? chapter.title : '';

  const myToken = ++renderToken;
  container.innerHTML = '';
  if (heading) {
    const h = document.createElement('h2');
    h.className = 'chapter-heading';
    h.textContent = heading;
    container.appendChild(h);
  }

  const paragraphs = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== heading);

  const restoreScroll = () => {
    const max = container.scrollHeight - container.clientHeight;
    container.scrollTop = Math.max(0, Math.floor(max * scrollRatio));
  };

  const CHUNK_THRESHOLD = 2000;
  const CHUNK_SIZE = 500;

  // Small chapters: build once and append synchronously.
  if (paragraphs.length <= CHUNK_THRESHOLD) {
    const frag = document.createDocumentFragment();
    for (const p of paragraphs) {
      const el = document.createElement('p');
      el.textContent = p;
      frag.appendChild(el);
    }
    container.appendChild(frag);
    requestAnimationFrame(restoreScroll);
    return;
  }

  // Large chapters: append in per-frame chunks so the UI thread never freezes.
  let i = 0;
  const appendChunk = () => {
    if (myToken !== renderToken) return; // superseded by a newer chapter
    const frag = document.createDocumentFragment();
    const end = Math.min(i + CHUNK_SIZE, paragraphs.length);
    for (; i < end; i++) {
      const el = document.createElement('p');
      el.textContent = paragraphs[i];
      frag.appendChild(el);
    }
    container.appendChild(frag);
    if (i < paragraphs.length) {
      requestAnimationFrame(appendChunk);
    } else {
      requestAnimationFrame(restoreScroll);
    }
  };
  appendChunk();
}

function handleChapterText(chapterIndex: number, text: string, scrollRatio: number): void {
  currentChapterIndex = chapterIndex;
  const select = $<HTMLSelectElement>('#chapter-select');
  if (select) select.value = String(chapterIndex);
  renderChapterContent(text, scrollRatio);
}

function requestChapter(idx: number): void {
  if (!currentBook) return;
  // Optimistically reflect the target chapter and show feedback immediately,
  // so the switch never looks frozen while the extension replies.
  const select = $<HTMLSelectElement>('#chapter-select');
  if (select) select.value = String(idx);
  showLoading();
  send({ type: 'panelLoadChapter', bookId: currentBook.id, chapterIndex: idx });
}

function bindUi(): void {
  $('#btn-prev').addEventListener('click', () => {
    if (!currentBook) return;
    if (currentChapterIndex > 0) {
      requestChapter(currentChapterIndex - 1);
    } else {
      toast('已是第一章');
    }
  });

  $('#btn-next').addEventListener('click', () => {
    if (!currentBook) return;
    if (currentChapterIndex < currentBook.chapters.length - 1) {
      requestChapter(currentChapterIndex + 1);
    } else {
      toast('已是最后一章');
    }
  });

  $<HTMLSelectElement>('#chapter-select').addEventListener('change', (e) => {
    if (!currentBook) return;
    const idx = parseInt((e.target as HTMLSelectElement).value, 10);
    requestChapter(idx);
  });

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
}

window.addEventListener('message', (event) => {
  const msg = event.data as ExtToWebMsg;
  switch (msg.type) {
    case 'panelInit':
      currentBook = msg.book;
      currentChapterIndex = msg.chapterIndex;
      applySettings(msg.settings);
      renderReaderHeader();
      renderChapterContent(msg.chapterText, msg.progress.scrollRatio);
      break;
    case 'chapterText':
      handleChapterText(msg.chapterIndex, msg.text, msg.scrollRatio ?? 0);
      break;
    case 'settingsUpdated':
      applySettings(msg.settings);
      break;
    case 'error':
      toast(msg.message);
      // Don't leave the body stuck on the loading placeholder.
      {
        const container = $('#reader-content');
        if (container.querySelector('.placeholder')) {
          container.innerHTML = '';
          const p = document.createElement('p');
          p.className = 'placeholder';
          p.textContent = `加载失败：${msg.message}`;
          container.appendChild(p);
        }
      }
      break;
  }
});

bindUi();
send({ type: 'panelReady' });
