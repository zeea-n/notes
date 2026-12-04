import { INITIAL_CATEGORIES, INITIAL_NOTES, INITIAL_DDAYS } from './data.js';
import { renderMarkdown } from './markdown.js';

const STORAGE_NOTES = 'notes_app_notes_v2';
const STORAGE_CATS = 'notes_app_cats_v2';
const STORAGE_DDAYS = 'notes_app_ddays_v2';
const STORAGE_PREFS = 'notes_app_prefs_v4';
const STORAGE_SYNC = 'notes_app_sync_v1';
const STORAGE_UPDATED = 'notes_app_updated_v1';

// Load & migrate state
let categories = loadJSON(STORAGE_CATS, INITIAL_CATEGORIES);
let notes = loadJSON(STORAGE_NOTES, INITIAL_NOTES).map((n) => ({
  ...n,
  html: n.html ?? renderMarkdown(n.content || '')
}));
let ddays = loadJSON(STORAGE_DDAYS, INITIAL_DDAYS);
let syncConfig = loadJSON(STORAGE_SYNC, { url: '', token: '' });
let localUpdatedAt = Number(localStorage.getItem(STORAGE_UPDATED) || '0');
let syncPushTimer = null;
let prefs = loadJSON(STORAGE_PREFS, {
  fontSizeDesktop: 15,
  fontSizeMobile: 12.5,
  activeView: categories[0]?.name || '입시·시험정보',
  expandedCats: {} // default: every category is expanded unless explicitly set to false
});

let activeDetailId = null; // active note when viewing a category in 'list' mode
let globalQuery = '';
let editingNoteId = null;
let editingCategoryName = null; // null = creating new category, string = editing existing
let savedRange = null;

// DOM refs
const appShell = document.getElementById('appShell');
const sidebarNav = document.getElementById('sidebarNav');
const sidebarBackdrop = document.getElementById('sidebarBackdrop');
const globalSearchInput = document.getElementById('globalSearchInput');
const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
const closeSidebarBtn = document.getElementById('closeSidebarBtn');
const topbarTitle = document.getElementById('topbarTitle');
const editCategoryBtn = document.getElementById('editCategoryBtn');
const viewModeToggleBtn = document.getElementById('viewModeToggleBtn');
const mainContent = document.getElementById('mainContent');
const fontDecBtn = document.getElementById('fontDecBtn');
const fontIncBtn = document.getElementById('fontIncBtn');
const fontSizeLabel = document.getElementById('fontSizeLabel');
const newNoteBtn = document.getElementById('newNoteBtn');
const addCategoryBtn = document.getElementById('addCategoryBtn');
const syncModalBtn = document.getElementById('syncModalBtn');
const syncStatusEl = document.getElementById('syncStatus');
const exportBtn = document.getElementById('exportBtn');
const importBtn = document.getElementById('importBtn');
const importFile = document.getElementById('importFile');

// Editor refs
const editorBackdrop = document.getElementById('editorBackdrop');
const editorModal = document.getElementById('editorModal');
const editorCategory = document.getElementById('editorCategory');
const editorPin = document.getElementById('editorPin');
const editorTitle = document.getElementById('editorTitle');
const editorWysiwyg = document.getElementById('editorWysiwyg');
const editorDeleteBtn = document.getElementById('editorDeleteBtn');
const editorSaveBtn = document.getElementById('editorSaveBtn');
const editorFullscreenBtn = document.getElementById('editorFullscreenBtn');
const editorCloseBtn = document.getElementById('editorCloseBtn');
const editorToolbar = document.getElementById('editorToolbar');

// Table modal refs
const tableModalBackdrop = document.getElementById('tableModalBackdrop');
const tableCols = document.getElementById('tableCols');
const tableRows = document.getElementById('tableRows');
const tableCancelBtn = document.getElementById('tableCancelBtn');
const tableConfirmBtn = document.getElementById('tableConfirmBtn');

// Markdown paste modal refs
const mdModalBackdrop = document.getElementById('mdModalBackdrop');
const mdPasteInput = document.getElementById('mdPasteInput');
const mdCancelBtn = document.getElementById('mdCancelBtn');
const mdConfirmBtn = document.getElementById('mdConfirmBtn');

// Category modal refs
const catModalBackdrop = document.getElementById('catModalBackdrop');
const catModalTitle = document.getElementById('catModalTitle');
const newCatName = document.getElementById('newCatName');
const catDefaultExpanded = document.getElementById('catDefaultExpanded');
const catDeleteBtn = document.getElementById('catDeleteBtn');
const catCancelBtn = document.getElementById('catCancelBtn');
const catConfirmBtn = document.getElementById('catConfirmBtn');

// Sync modal refs
const syncModalBackdrop = document.getElementById('syncModalBackdrop');
const syncUrlInput = document.getElementById('syncUrlInput');
const syncTokenInput = document.getElementById('syncTokenInput');
const syncModalMsg = document.getElementById('syncModalMsg');
const syncDisconnectBtn = document.getElementById('syncDisconnectBtn');
const syncCancelBtn = document.getElementById('syncCancelBtn');
const syncPullBtn = document.getElementById('syncPullBtn');
const syncPushBtn = document.getElementById('syncPushBtn');

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function setSyncStatus(text) {
  if (syncStatusEl) syncStatusEl.textContent = text;
}

function saveAll(skipCloudPush = false) {
  localStorage.setItem(STORAGE_NOTES, JSON.stringify(notes));
  localStorage.setItem(STORAGE_CATS, JSON.stringify(categories));
  localStorage.setItem(STORAGE_DDAYS, JSON.stringify(ddays));
  localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs));
  if (!skipCloudPush) {
    localUpdatedAt = Date.now();
    localStorage.setItem(STORAGE_UPDATED, String(localUpdatedAt));
    scheduleCloudPush();
  }
}

function scheduleCloudPush() {
  if (!syncConfig.url || !syncConfig.token) return;
  clearTimeout(syncPushTimer);
  setSyncStatus('드라이브 저장 중...');
  syncPushTimer = setTimeout(() => {
    pushToDrive().catch(() => {});
  }, 500);
}

async function pushToDrive() {
  if (!syncConfig.url || !syncConfig.token) return false;
  setSyncStatus('드라이브 저장 중...');
  const payload = {
    token: syncConfig.token,
    data: {
      categories,
      notes,
      ddays,
      updatedAt: localUpdatedAt || Date.now()
    }
  };
  try {
    const res = await fetch(syncConfig.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Sync failed');
    const timeStr = new Date().toTimeString().slice(0, 5);
    setSyncStatus(`드라이브 동기화됨 (${timeStr})`);
    return true;
  } catch (err) {
    setSyncStatus('동기화 오류 (로컬 저장됨)');
    throw err;
  }
}

async function pullFromDrive(force = false) {
  if (!syncConfig.url || !syncConfig.token) return false;
  setSyncStatus('드라이브 확인 중...');
  try {
    const sep = syncConfig.url.includes('?') ? '&' : '?';
    const res = await fetch(`${syncConfig.url}${sep}token=${encodeURIComponent(syncConfig.token)}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Unauthorized');
    const remote = json.data || {};
    const remoteUpdated = Number(remote.updatedAt || 0);
    if (Array.isArray(remote.notes) && (force || remoteUpdated > localUpdatedAt)) {
      if (Array.isArray(remote.categories) && remote.categories.length > 0) {
        categories = remote.categories;
      }
      notes = remote.notes.map((n) => ({
        ...n,
        html: n.html ?? renderMarkdown(n.content || '')
      }));
      if (Array.isArray(remote.ddays)) ddays = remote.ddays;
      localUpdatedAt = remoteUpdated || Date.now();
      localStorage.setItem(STORAGE_UPDATED, String(localUpdatedAt));
      if (!categories.some((c) => c.name === prefs.activeView) && prefs.activeView !== '디데이') {
        prefs.activeView = categories[0]?.name || '입시·시험정보';
      }
      saveAll(true);
      renderAll();
    }
    const timeStr = new Date().toTimeString().slice(0, 5);
    setSyncStatus(`드라이브 동기화됨 (${timeStr})`);
    return true;
  } catch (err) {
    setSyncStatus('동기화 연결 확인 필요');
    throw err;
  }
}

function getCurrentFontSize() {
  return isMobile() ? (prefs.fontSizeMobile ?? 12.5) : (prefs.fontSizeDesktop ?? 15);
}

function setCurrentFontSize(val) {
  if (isMobile()) prefs.fontSizeMobile = val;
  else prefs.fontSizeDesktop = val;
}

function applyFontSize() {
  const size = getCurrentFontSize();
  document.documentElement.style.setProperty('--base-size', `${size}px`);
  fontSizeLabel.textContent = Number.isInteger(size) ? `${size}` : size.toFixed(1);
}

function getCategoryObj(name) {
  return categories.find((c) => c.name === name);
}

function getNotesByCategory(catName) {
  return notes
    .filter((n) => n.category === catName)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

function stripHtml(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html || '';
  return (tmp.textContent || tmp.innerText || '').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightSearchTerm(container, query) {
  const q = query.trim();
  if (!q) return;

  const regex = new RegExp(`(${escapeRegExp(q)})`, 'gi');
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && regex.test(node.nodeValue)) {
      textNodes.push(node);
    }
    regex.lastIndex = 0;
  }

  for (const textNode of textNodes) {
    const parts = textNode.nodeValue.split(regex);
    if (parts.length <= 1) continue;
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (part.toLowerCase() === q.toLowerCase()) {
        const mark = document.createElement('mark');
        mark.className = 'search-hit';
        mark.textContent = part;
        frag.appendChild(mark);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    }
    textNode.parentNode.replaceChild(frag, textNode);
  }
}

function isMobile() {
  return window.innerWidth <= 768;
}

function closeMobileSidebar() {
  appShell.classList.remove('mobile-sidebar-open');
}

function jumpToNote(note) {
  const catObj = getCategoryObj(note.category);
  const mode = catObj?.mode || 'list';

  prefs.activeView = note.category;
  prefs.expandedCats[note.category] = true;

  if (mode === 'list') {
    activeDetailId = note.id;
    saveAll();
    renderAll();
    closeMobileSidebar();
    requestAnimationFrame(() => {
      const hit = mainContent.querySelector('mark.search-hit');
      if (hit) hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else window.scrollTo({ top: 0, behavior: 'instant' });
    });
  } else {
    activeDetailId = null;
    saveAll();
    renderAll();
    closeMobileSidebar();
    requestAnimationFrame(() => {
      const el = document.getElementById(`sec-${note.id}`);
      if (el) {
        const hit = el.querySelector('mark.search-hit');
        (hit || el).scrollIntoView({ behavior: 'smooth', block: hit ? 'center' : 'start' });
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 700);
      }
    });
  }
}

// ── Render Sidebar (Global Search Results OR Expandable Category TOC) ──
function renderSidebar() {
  sidebarNav.innerHTML = '';

  const q = globalQuery.trim().toLowerCase();
  if (q) {
    const matches = notes.filter((n) => {
      const plain = stripHtml(n.html).toLowerCase();
      return n.title.toLowerCase().includes(q) || plain.includes(q);
    });

    const label = document.createElement('div');
    label.className = 'search-results-label';
    label.textContent = `검색 결과 ${matches.length}건`;
    sidebarNav.appendChild(label);

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = '일치하는 노트가 없습니다.';
      sidebarNav.appendChild(empty);
      return;
    }

    for (const note of matches) {
      const plain = stripHtml(note.html);
      const idx = plain.toLowerCase().indexOf(q);
      let snippet = plain.slice(0, 48);
      if (idx > 14) {
        snippet = '…' + plain.slice(Math.max(0, idx - 12), idx + 36);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-btn';
      btn.innerHTML = `
        <div class="search-result-title"></div>
        <div class="search-result-meta"></div>
      `;
      btn.querySelector('.search-result-title').textContent = note.title;
      btn.querySelector('.search-result-meta').textContent = `${note.category} · ${snippet}`;
      btn.addEventListener('click', () => jumpToNote(note));
      sidebarNav.appendChild(btn);
    }
    return;
  }

  for (const cat of categories) {
    const catNotes = getNotesByCategory(cat.name);
    const expanded =
      cat.name in prefs.expandedCats
        ? Boolean(prefs.expandedCats[cat.name])
        : cat.defaultExpanded !== false;
    const isActive = prefs.activeView === cat.name;

    const group = document.createElement('div');
    group.className = 'nav-group';

    const row = document.createElement('div');
    row.className = `nav-cat-row${isActive ? ' active' : ''}`;

    const toggle = document.createElement('button');
    toggle.className = 'nav-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', `${cat.name} 목차 펼치기/접기`);
    toggle.textContent = expanded ? '▾' : '▸';
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      prefs.expandedCats[cat.name] = !expanded;
      saveAll();
      renderSidebar();
    });

    const catBtn = document.createElement('button');
    catBtn.className = 'nav-cat-btn';
    catBtn.type = 'button';
    catBtn.setAttribute('aria-label', `${cat.name} (${catNotes.length})`);
    const nameSpan = document.createElement('span');
    nameSpan.textContent = cat.name;
    const countSpan = document.createElement('span');
    countSpan.className = 'nav-count';
    countSpan.textContent = String(catNotes.length);
    catBtn.append(nameSpan, countSpan);

    catBtn.addEventListener('click', () => {
      prefs.activeView = cat.name;
      activeDetailId = null;
      saveAll();
      renderAll();
      closeMobileSidebar();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });

    row.append(toggle, catBtn);
    group.appendChild(row);

    const sublist = document.createElement('ul');
    sublist.className = 'nav-sublist';
    sublist.hidden = !expanded;

    for (const note of catNotes) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `nav-sub-btn${
        prefs.activeView === cat.name && activeDetailId === note.id ? ' active' : ''
      }`;
      btn.textContent = note.title;
      btn.title = note.title;
      btn.addEventListener('click', () => jumpToNote(note));
      li.appendChild(btn);
      sublist.appendChild(li);
    }

    group.appendChild(sublist);
    sidebarNav.appendChild(group);
  }

  // Divider + D-Day
  const div = document.createElement('div');
  div.className = 'nav-divider';
  sidebarNav.appendChild(div);

  const ddayBtn = document.createElement('button');
  ddayBtn.type = 'button';
  ddayBtn.className = `nav-dday-btn${prefs.activeView === '디데이' ? ' active' : ''}`;
  ddayBtn.setAttribute('aria-label', `디데이 (${ddays.length})`);
  ddayBtn.innerHTML = `<span>디데이</span><span class="nav-count">${ddays.length}</span>`;
  ddayBtn.addEventListener('click', () => {
    prefs.activeView = '디데이';
    activeDetailId = null;
    saveAll();
    renderAll();
    closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  sidebarNav.appendChild(ddayBtn);
}

// ── Render Main Content ──
function renderMain() {
  topbarTitle.textContent = prefs.activeView;
  newNoteBtn.hidden = prefs.activeView === '디데이';

  if (prefs.activeView === '디데이') {
    editCategoryBtn.hidden = true;
    viewModeToggleBtn.hidden = true;
    renderDDayView();
    return;
  }

  const catObj = getCategoryObj(prefs.activeView);
  const mode = catObj?.mode || 'continuous';

  editCategoryBtn.hidden = false;
  viewModeToggleBtn.hidden = false;
  viewModeToggleBtn.textContent = mode === 'continuous' ? '펼쳐보기' : '리스트';

  if (mode === 'list') {
    renderListModeView(prefs.activeView);
    return;
  }

  renderContinuousModeView(prefs.activeView);
}

function renderContinuousModeView(catName) {
  const catNotes = getNotesByCategory(catName);
  if (catNotes.length === 0) {
    mainContent.innerHTML = '<div class="empty-state">등록된 노트가 없습니다. 우측 상단에서 + 새 노트를 추가해 보세요.</div>';
    return;
  }

  mainContent.innerHTML = '';
  for (const note of catNotes) {
    const sec = document.createElement('section');
    sec.className = 'note-section';
    sec.id = `sec-${note.id}`;

    const head = document.createElement('div');
    head.className = 'note-section-head';

    const title = document.createElement('h2');
    title.className = 'note-section-title';
    title.textContent = note.title;
    if (note.pinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-dot';
      pin.textContent = '고정';
      title.appendChild(pin);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'text-btn';
    editBtn.textContent = '편집';
    editBtn.addEventListener('click', () => openEditor(note.id));

    head.append(title, editBtn);

    const body = document.createElement('div');
    body.className = 'md-body';
    body.innerHTML = note.html;
    if (globalQuery.trim()) {
      highlightSearchTerm(title, globalQuery);
      highlightSearchTerm(body, globalQuery);
    }

    sec.append(head, body);
    mainContent.appendChild(sec);
  }
}

function renderListModeView(catName) {
  if (activeDetailId) {
    const note = notes.find((n) => n.id === activeDetailId && n.category === catName);
    if (!note) {
      activeDetailId = null;
      renderListModeView(catName);
      return;
    }

    mainContent.innerHTML = '';

    const bar = document.createElement('div');
    bar.className = 'detail-topbar';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'ghost-btn';
    backBtn.textContent = '← 목록';
    backBtn.addEventListener('click', () => {
      activeDetailId = null;
      renderAll();
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'ghost-btn';
    editBtn.textContent = '편집';
    editBtn.addEventListener('click', () => openEditor(note.id));

    bar.append(backBtn, editBtn);

    const title = document.createElement('h2');
    title.className = 'detail-title';
    title.textContent = note.title;

    const body = document.createElement('div');
    body.className = 'md-body';
    body.innerHTML = note.html;
    if (globalQuery.trim()) {
      highlightSearchTerm(title, globalQuery);
      highlightSearchTerm(body, globalQuery);
    }

    mainContent.append(bar, title, body);
    return;
  }

  const list = getNotesByCategory(catName);
  mainContent.innerHTML = '';

  const ul = document.createElement('ul');
  ul.className = 'theory-list';

  if (list.length === 0) {
    ul.innerHTML = '<li class="empty-state">등록된 노트가 없습니다. 우측 상단에서 + 새 노트를 추가해 보세요.</li>';
  } else {
    for (const note of list) {
      const li = document.createElement('li');
      li.className = 'theory-item';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theory-item-btn';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'theory-item-title';
      titleSpan.textContent = note.title;
      if (note.pinned) {
        const pin = document.createElement('span');
        pin.className = 'pin-dot';
        pin.textContent = '고정';
        titleSpan.appendChild(pin);
      }

      const meta = document.createElement('span');
      meta.className = 'theory-item-meta';
      meta.textContent = note.updatedAt || '';

      btn.append(titleSpan, meta);
      btn.addEventListener('click', () => {
        activeDetailId = note.id;
        renderAll();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });

      li.appendChild(btn);
      ul.appendChild(li);
    }
  }

  mainContent.appendChild(ul);
}

// ── D-Day Calculator ──
function calcDateDiff(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(y, m - 1, d);
  const diffDays = Math.round((today - target) / 86400000);

  if (diffDays === 0) return { main: '오늘 (D-Day)', sub: '0일' };

  const isPast = diffDays > 0;
  const start = isPast ? target : today;
  const end = isPast ? today : target;

  let years = end.getFullYear() - start.getFullYear();
  let months = end.getMonth() - start.getMonth();
  let days = end.getDate() - start.getDate();

  if (days < 0) {
    months -= 1;
    const prevLast = new Date(end.getFullYear(), end.getMonth(), 0).getDate();
    days += prevLast;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const parts = [];
  if (years > 0) parts.push(`${years}년`);
  if (months > 0) parts.push(`${months}개월`);
  if (days > 0 || parts.length === 0) parts.push(`${days}일`);

  return isPast
    ? { main: `${parts.join(' ')}째`, sub: `${diffDays.toLocaleString()}일` }
    : { main: `${parts.join(' ')} 남음`, sub: `D-${Math.abs(diffDays).toLocaleString()}` };
}

function renderDDayView() {
  mainContent.innerHTML = '';

  const form = document.createElement('form');
  form.className = 'dday-form';
  form.innerHTML = `
    <input type="text" id="ddayLabelInput" placeholder="예: LG그램 노트북 쓴 지" required />
    <input type="date" id="ddayDateInput" required />
    <button type="submit" class="primary-btn">추가</button>
  `;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const label = form.querySelector('#ddayLabelInput').value.trim();
    const date = form.querySelector('#ddayDateInput').value;
    if (!label || !date) return;
    ddays.unshift({ id: `dd-${Date.now()}`, label, date });
    saveAll();
    renderAll();
  });

  const list = document.createElement('ul');
  list.className = 'dday-list';

  if (ddays.length === 0) {
    list.innerHTML = '<li class="empty-state">등록된 디데이가 없습니다.</li>';
  } else {
    for (const item of ddays) {
      const calc = calcDateDiff(item.date);
      const li = document.createElement('li');
      li.className = 'dday-row';
      li.innerHTML = `
        <div class="dday-left">
          <div class="dday-label"></div>
          <div class="dday-date">${item.date}</div>
        </div>
        <div class="dday-right">
          <div>
            <div class="dday-elapsed">${calc.main}</div>
            <div class="dday-days">${calc.sub}</div>
          </div>
          <button type="button" class="text-btn" aria-label="삭제">삭제</button>
        </div>
      `;
      li.querySelector('.dday-label').textContent = item.label;
      li.querySelector('.text-btn').addEventListener('click', () => {
        ddays = ddays.filter((d) => d.id !== item.id);
        saveAll();
        renderAll();
      });
      list.appendChild(li);
    }
  }

  mainContent.append(form, list);
}

// ── WYSIWYG Editor Logic ──
function populateCategorySelect(selectedName) {
  editorCategory.innerHTML = '';
  for (const cat of categories) {
    const opt = document.createElement('option');
    opt.value = cat.name;
    opt.textContent = `${cat.name} (${cat.mode === 'continuous' ? '펼쳐보기' : '리스트'})`;
    if (cat.name === selectedName) opt.selected = true;
    editorCategory.appendChild(opt);
  }
}

function applyEditorFullscreen() {
  const isFs = Boolean(prefs.editorFullscreen);
  editorModal.classList.toggle('fullscreen', isFs);
  editorBackdrop.classList.toggle('editor-fs', isFs);
  if (editorFullscreenBtn) {
    editorFullscreenBtn.textContent = isFs ? '❐' : '⛶';
    editorFullscreenBtn.title = isFs ? '창 모드로 축소' : '전체화면으로 확대';
    editorFullscreenBtn.setAttribute('aria-label', editorFullscreenBtn.title);
  }
}

function openEditor(noteId = null) {
  editingNoteId = noteId;
  const defaultCat = getCategoryObj(prefs.activeView)
    ? prefs.activeView
    : categories[0]?.name || '입시·시험정보';

  if (noteId) {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return;
    populateCategorySelect(note.category);
    editorPin.checked = Boolean(note.pinned);
    editorTitle.value = note.title;
    editorWysiwyg.innerHTML = note.html || '<p><br></p>';
    editorDeleteBtn.hidden = false;
  } else {
    populateCategorySelect(defaultCat);
    editorPin.checked = false;
    editorTitle.value = '';
    editorWysiwyg.innerHTML = '';
    editorDeleteBtn.hidden = true;
  }

  applyEditorFullscreen();
  editorBackdrop.hidden = false;
  editorTitle.focus();
}

function closeEditor() {
  editorBackdrop.hidden = true;
  editingNoteId = null;
}

function saveEditor() {
  const title = editorTitle.value.trim();
  const html = editorWysiwyg.innerHTML.trim();
  const category = editorCategory.value;
  const pinned = editorPin.checked;

  if (!title) {
    editorTitle.focus();
    return;
  }

  const today = new Date().toISOString().slice(0, 10);

  if (editingNoteId) {
    const idx = notes.findIndex((n) => n.id === editingNoteId);
    if (idx !== -1) {
      notes[idx] = { ...notes[idx], title, html, category, pinned, updatedAt: today };
    }
  } else {
    const newId = `nt-${Date.now()}`;
    notes.unshift({ id: newId, title, html, category, pinned, updatedAt: today });
    prefs.activeView = category;
    prefs.expandedCats[category] = true;
    const catObj = getCategoryObj(category);
    if (catObj?.mode === 'list') activeDetailId = newId;
  }

  saveAll();
  closeEditor();
  renderAll();
}

function deleteCurrentNote() {
  if (!editingNoteId) return;
  if (!confirm('이 노트를 삭제할까요?')) return;
  notes = notes.filter((n) => n.id !== editingNoteId);
  if (activeDetailId === editingNoteId) activeDetailId = null;
  saveAll();
  closeEditor();
  renderAll();
}

function saveSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorWysiwyg.contains(sel.anchorNode)) {
    savedRange = sel.getRangeAt(0).cloneRange();
  }
}

function restoreSelection() {
  editorWysiwyg.focus();
  if (!savedRange) return;
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedRange);
}

function toggleSubheading() {
  editorWysiwyg.focus();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  let node = sel.anchorNode;
  while (node && node !== editorWysiwyg) {
    if (node.nodeType === 1 && node.tagName === 'H2' && node.classList.contains('subhead')) {
      document.execCommand('formatBlock', false, 'p');
      return;
    }
    node = node.parentNode;
  }

  document.execCommand('formatBlock', false, 'h2');
  const afterSel = window.getSelection();
  let cur = afterSel?.anchorNode;
  while (cur && cur !== editorWysiwyg) {
    if (cur.nodeType === 1 && cur.tagName === 'H2') {
      cur.classList.add('subhead');
      break;
    }
    cur = cur.parentNode;
  }
}

function insertHtmlTable(cols, rows) {
  const c = Math.max(1, Math.min(8, cols));
  const r = Math.max(1, Math.min(15, rows));
  let tbl = '<div class="table-wrap"><table><thead><tr>';
  for (let i = 0; i < c; i++) tbl += `<th>열 ${i + 1}</th>`;
  tbl += '</tr></thead><tbody>';
  for (let ri = 0; ri < r; ri++) {
    tbl += '<tr>';
    for (let ci = 0; ci < c; ci++) tbl += '<td><br></td>';
    tbl += '</tr>';
  }
  tbl += '</tbody></table></div><p><br></p>';

  restoreSelection();
  document.execCommand('insertHTML', false, tbl);
}

// Keep focus in WYSIWYG editor when clicking toolbar buttons
editorToolbar.addEventListener('mousedown', (e) => {
  if (e.target.closest('button')) {
    e.preventDefault();
  }
});

editorToolbar.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.symbol) {
    editorWysiwyg.focus();
    document.execCommand('insertText', false, btn.dataset.symbol);
    return;
  }

  switch (btn.dataset.action) {
    case 'highlight':
      // Bold renders with font-weight 600 + #EDF6FA highlight background via CSS
      editorWysiwyg.focus();
      document.execCommand('bold', false, null);
      break;
    case 'underline':
      editorWysiwyg.focus();
      document.execCommand('underline', false, null);
      break;
    case 'subhead':
      toggleSubheading();
      break;
    case 'bullet':
      editorWysiwyg.focus();
      document.execCommand('insertUnorderedList', false, null);
      break;
    case 'subbullet':
      editorWysiwyg.focus();
      document.execCommand('indent', false, null);
      break;
    case 'ordered':
      editorWysiwyg.focus();
      document.execCommand('insertOrderedList', false, null);
      break;
    case 'table':
      saveSelection();
      tableModalBackdrop.hidden = false;
      tableCols.focus();
      break;
    case 'md-paste':
      saveSelection();
      mdPasteInput.value = '';
      mdModalBackdrop.hidden = false;
      mdPasteInput.focus();
      break;
  }
});

// Helper: find closest block element inside editorWysiwyg
function getEditorBlock(node) {
  let cur = node?.nodeType === 3 ? node.parentNode : node;
  while (cur && cur !== editorWysiwyg) {
    if (cur.nodeType === 1 && /^(P|DIV|LI|H2|H3|BLOCKQUOTE)$/.test(cur.tagName)) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return editorWysiwyg;
}

function getTextBeforeCursorInBlock(block, range) {
  const preRange = document.createRange();
  preRange.selectNodeContents(block);
  preRange.setEnd(range.startContainer, range.startOffset);
  return {
    text: preRange.toString().replace(/\u00A0/g, ' '),
    preRange
  };
}

function applySubheadingBlock() {
  document.execCommand('formatBlock', false, 'h2');
  const afterSel = window.getSelection();
  let cur = afterSel?.anchorNode;
  while (cur && cur !== editorWysiwyg) {
    if (cur.nodeType === 1 && cur.tagName === 'H2') {
      cur.classList.add('subhead');
      break;
    }
    cur = cur.parentNode;
  }
}

// Keyboard shortcuts & live Markdown auto-formatting inside WYSIWYG editor
editorWysiwyg.addEventListener('keydown', (e) => {
  if (e.isComposing) return;

  // Tab / Shift+Tab for nested lists
  if (e.key === 'Tab') {
    e.preventDefault();
    document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
    return;
  }

  // Ctrl/Cmd + B: 강조 (Bold + #EDF6FA highlight)
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    document.execCommand('bold', false, null);
    return;
  }

  // Ctrl/Cmd + U: 밑줄
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'u') {
    e.preventDefault();
    document.execCommand('underline', false, null);
    return;
  }

  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (!editorWysiwyg.contains(range.startContainer)) return;

  const block = getEditorBlock(range.startContainer);
  const inList = Boolean(block.closest && block.closest('li'));
  const inTable = Boolean(block.closest && block.closest('table'));

  // Space triggers: ## (소제목), - / * (목록), ' -' (하위목록), 1. (번호목록)
  if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const { text: before, preRange } = getTextBeforeCursorInBlock(block, range);

    if (before === '##' && !inList && !inTable) {
      e.preventDefault();
      preRange.deleteContents();
      applySubheadingBlock();
      return;
    }

    if ((before === '-' || before === '*') && !inList) {
      e.preventDefault();
      preRange.deleteContents();
      document.execCommand('insertUnorderedList', false, null);
      return;
    }

    if (/^\s+[-*]$/.test(before)) {
      e.preventDefault();
      preRange.deleteContents();
      if (!inList) {
        document.execCommand('insertUnorderedList', false, null);
      }
      document.execCommand('indent', false, null);
      return;
    }

    if (before === '1.' && !inList) {
      e.preventDefault();
      preRange.deleteContents();
      document.execCommand('insertOrderedList', false, null);
      return;
    }
  }

  // Enter trigger: --- (구분선)
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !inList && !inTable) {
    const { text: before, preRange } = getTextBeforeCursorInBlock(block, range);
    const fullText = (block.textContent || '').replace(/\u00A0/g, ' ').trim();
    if (before.trim() === '---' && fullText === '---') {
      e.preventDefault();
      const hr = document.createElement('hr');
      const p = document.createElement('p');
      p.innerHTML = '<br>';

      if (block !== editorWysiwyg) {
        block.parentNode.insertBefore(hr, block);
        block.parentNode.insertBefore(p, block);
        block.remove();
      } else {
        preRange.deleteContents();
        editorWysiwyg.appendChild(hr);
        editorWysiwyg.appendChild(p);
      }

      const newRange = document.createRange();
      newRange.setStart(p, 0);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
    }
  }
});

// Strip rich external styles on paste (paste clean plain text)
editorWysiwyg.addEventListener('paste', (e) => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, text);
});

editorSaveBtn.addEventListener('click', saveEditor);
editorDeleteBtn.addEventListener('click', deleteCurrentNote);
editorFullscreenBtn?.addEventListener('click', () => {
  prefs.editorFullscreen = !prefs.editorFullscreen;
  localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs));
  applyEditorFullscreen();
});
editorCloseBtn.addEventListener('click', closeEditor);
editorBackdrop.addEventListener('click', (e) => {
  if (e.target === editorBackdrop) closeEditor();
});

// Markdown paste modal events
function insertMarkdownFromModal() {
  const raw = mdPasteInput.value;
  mdModalBackdrop.hidden = true;
  if (!raw || !raw.trim()) {
    restoreSelection();
    return;
  }
  const html = renderMarkdown(raw);
  const isEmpty = !editorWysiwyg.textContent.trim() && !editorWysiwyg.querySelector('table, hr');
  if (isEmpty && !savedRange) {
    editorWysiwyg.innerHTML = `${html}<p><br></p>`;
    editorWysiwyg.focus();
  } else {
    restoreSelection();
    document.execCommand('insertHTML', false, `${html}<p><br></p>`);
  }
}

mdCancelBtn.addEventListener('click', () => {
  mdModalBackdrop.hidden = true;
  restoreSelection();
});
mdConfirmBtn.addEventListener('click', insertMarkdownFromModal);
mdModalBackdrop.addEventListener('click', (e) => {
  if (e.target === mdModalBackdrop) {
    mdModalBackdrop.hidden = true;
    restoreSelection();
  }
});
mdPasteInput.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    insertMarkdownFromModal();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    mdModalBackdrop.hidden = true;
    restoreSelection();
  }
});

// Table modal events
tableCancelBtn.addEventListener('click', () => {
  tableModalBackdrop.hidden = true;
  restoreSelection();
});
tableConfirmBtn.addEventListener('click', () => {
  tableModalBackdrop.hidden = true;
  insertHtmlTable(Number(tableCols.value), Number(tableRows.value));
});
tableModalBackdrop.addEventListener('click', (e) => {
  if (e.target === tableModalBackdrop) tableModalBackdrop.hidden = true;
});

// Add / Edit Category modal
function openCategoryModal(existingName = null) {
  editingCategoryName = existingName;
  if (existingName) {
    const catObj = getCategoryObj(existingName);
    if (!catObj) return;
    catModalTitle.textContent = '분류 편집';
    newCatName.value = catObj.name;
    const radio = document.querySelector(`input[name="newCatMode"][value="${catObj.mode}"]`);
    if (radio) radio.checked = true;
    catDefaultExpanded.checked = catObj.defaultExpanded !== false;
    catDeleteBtn.hidden = categories.length <= 1;
    catConfirmBtn.textContent = '저장';
  } else {
    catModalTitle.textContent = '새 분류 추가';
    newCatName.value = '';
    const radio = document.querySelector('input[name="newCatMode"][value="continuous"]');
    if (radio) radio.checked = true;
    catDefaultExpanded.checked = true;
    catDeleteBtn.hidden = true;
    catConfirmBtn.textContent = '추가';
  }
  catModalBackdrop.hidden = false;
  newCatName.focus();
}

addCategoryBtn.addEventListener('click', () => openCategoryModal(null));
editCategoryBtn.addEventListener('click', () => {
  if (getCategoryObj(prefs.activeView)) openCategoryModal(prefs.activeView);
});
catCancelBtn.addEventListener('click', () => {
  catModalBackdrop.hidden = true;
  editingCategoryName = null;
});
catDeleteBtn.addEventListener('click', () => {
  if (!editingCategoryName || categories.length <= 1) return;
  const count = getNotesByCategory(editingCategoryName).length;
  const msg = count > 0
    ? `'${editingCategoryName}' 분류와 안의 노트 ${count}개를 모두 삭제할까요?`
    : `'${editingCategoryName}' 분류를 삭제할까요?`;
  if (!confirm(msg)) return;
  categories = categories.filter((c) => c.name !== editingCategoryName);
  notes = notes.filter((n) => n.category !== editingCategoryName);
  delete prefs.expandedCats[editingCategoryName];
  prefs.activeView = categories[0].name;
  activeDetailId = null;
  saveAll();
  catModalBackdrop.hidden = true;
  editingCategoryName = null;
  renderAll();
});
catConfirmBtn.addEventListener('click', () => {
  const name = newCatName.value.trim();
  const mode = document.querySelector('input[name="newCatMode"]:checked')?.value || 'continuous';
  const defaultExpanded = catDefaultExpanded.checked;
  if (!name) {
    newCatName.focus();
    return;
  }

  if (editingCategoryName) {
    if (name !== editingCategoryName && categories.some((c) => c.name === name)) {
      alert('이미 존재하는 분류 이름입니다.');
      return;
    }
    const catObj = getCategoryObj(editingCategoryName);
    if (catObj) {
      catObj.name = name;
      catObj.mode = mode;
      catObj.defaultExpanded = defaultExpanded;
    }
    if (name !== editingCategoryName) {
      notes.forEach((n) => {
        if (n.category === editingCategoryName) n.category = name;
      });
      delete prefs.expandedCats[editingCategoryName];
      if (prefs.activeView === editingCategoryName) prefs.activeView = name;
    }
    prefs.expandedCats[name] = defaultExpanded;
    activeDetailId = null;
  } else {
    if (categories.some((c) => c.name === name)) {
      alert('이미 존재하는 분류 이름입니다.');
      return;
    }
    categories.push({ name, mode, defaultExpanded });
    prefs.activeView = name;
    prefs.expandedCats[name] = defaultExpanded;
    activeDetailId = null;
  }

  saveAll();
  catModalBackdrop.hidden = true;
  editingCategoryName = null;
  renderAll();
  closeMobileSidebar();
});
catModalBackdrop.addEventListener('click', (e) => {
  if (e.target === catModalBackdrop) {
    catModalBackdrop.hidden = true;
    editingCategoryName = null;
  }
});

// Topbar View Mode Toggle (switch any category between 펼쳐보기 & 리스트 anytime)
viewModeToggleBtn.addEventListener('click', () => {
  const catObj = getCategoryObj(prefs.activeView);
  if (!catObj) return;
  catObj.mode = catObj.mode === 'continuous' ? 'list' : 'continuous';
  activeDetailId = null;
  saveAll();
  renderAll();
});

// Global Search in Sidebar Top
globalSearchInput.addEventListener('input', (e) => {
  globalQuery = e.target.value;
  renderSidebar();
  renderMain();
});

// Sidebar toggle
toggleSidebarBtn.addEventListener('click', () => {
  if (isMobile()) {
    appShell.classList.toggle('mobile-sidebar-open');
  } else {
    appShell.classList.toggle('sidebar-collapsed');
  }
});
closeSidebarBtn.addEventListener('click', closeMobileSidebar);
sidebarBackdrop.addEventListener('click', closeMobileSidebar);

// Font size controls (10.5px ~ 18px, stored separately for PC & mobile)
fontDecBtn.addEventListener('click', () => {
  const next = Math.max(10.5, Number((getCurrentFontSize() - 0.5).toFixed(1)));
  setCurrentFontSize(next);
  applyFontSize();
  saveAll();
});
fontIncBtn.addEventListener('click', () => {
  const next = Math.min(18, Number((getCurrentFontSize() + 0.5).toFixed(1)));
  setCurrentFontSize(next);
  applyFontSize();
  saveAll();
});

window.addEventListener('resize', applyFontSize);

newNoteBtn.addEventListener('click', () => openEditor(null));

// Backup / Restore JSON
exportBtn.addEventListener('click', () => {
  const payload = JSON.stringify({ categories, notes, ddays }, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

importBtn.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (Array.isArray(parsed.categories)) categories = parsed.categories;
    if (Array.isArray(parsed.notes)) {
      notes = parsed.notes.map((n) => ({
        ...n,
        html: n.html ?? renderMarkdown(n.content || '')
      }));
    }
    if (Array.isArray(parsed.ddays)) ddays = parsed.ddays;
    saveAll();
    renderAll();
    alert('불러오기가 완료되었습니다.');
  } catch {
    alert('올바른 JSON 백업 파일이 아닙니다.');
  }
  importFile.value = '';
});

// Google Drive Sync Modal Events
syncModalBtn.addEventListener('click', () => {
  syncUrlInput.value = syncConfig.url || '';
  syncTokenInput.value = syncConfig.token || '';
  syncModalMsg.textContent = '';
  syncDisconnectBtn.hidden = !syncConfig.url;
  syncModalBackdrop.hidden = false;
  syncUrlInput.focus();
});

syncCancelBtn.addEventListener('click', () => {
  syncModalBackdrop.hidden = true;
});

syncModalBackdrop.addEventListener('click', (e) => {
  if (e.target === syncModalBackdrop) syncModalBackdrop.hidden = true;
});

syncDisconnectBtn.addEventListener('click', () => {
  syncConfig = { url: '', token: '' };
  localStorage.setItem(STORAGE_SYNC, JSON.stringify(syncConfig));
  setSyncStatus('로컬 저장');
  syncModalBackdrop.hidden = true;
});

syncPushBtn.addEventListener('click', async () => {
  const url = syncUrlInput.value.trim();
  const token = syncTokenInput.value.trim();
  if (!url || !token) {
    syncModalMsg.textContent = '웹 앱 URL과 비밀 키를 모두 입력하세요.';
    return;
  }
  syncConfig = { url, token };
  localStorage.setItem(STORAGE_SYNC, JSON.stringify(syncConfig));
  syncModalMsg.textContent = '구글드라이브에 저장 중...';
  try {
    await pushToDrive();
    syncModalMsg.textContent = '연결 및 저장 완료!';
    setTimeout(() => {
      syncModalBackdrop.hidden = true;
    }, 600);
  } catch {
    syncModalMsg.textContent = '연결 실패: URL 또는 비밀 키를 확인하세요.';
  }
});

syncPullBtn.addEventListener('click', async () => {
  const url = syncUrlInput.value.trim();
  const token = syncTokenInput.value.trim();
  if (!url || !token) {
    syncModalMsg.textContent = '웹 앱 URL과 비밀 키를 모두 입력하세요.';
    return;
  }
  syncConfig = { url, token };
  localStorage.setItem(STORAGE_SYNC, JSON.stringify(syncConfig));
  syncModalMsg.textContent = '구글드라이브에서 불러오는 중...';
  try {
    await pullFromDrive(true);
    syncModalMsg.textContent = '불러오기 완료!';
    setTimeout(() => {
      syncModalBackdrop.hidden = true;
    }, 600);
  } catch {
    syncModalMsg.textContent = '불러오기 실패: URL 또는 비밀 키를 확인하세요.';
  }
});

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

function renderAll() {
  applyFontSize();
  renderSidebar();
  renderMain();
}

renderAll();

// Auto-pull latest data from Google Drive on app open (if configured)
if (syncConfig.url && syncConfig.token) {
  pullFromDrive(false).catch(() => {});
} else {
  setSyncStatus('로컬 저장');
}
