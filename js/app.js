import { LocalDocuments } from './storage.js';
import { checkKoreanText } from './spellcheck.js';

const $ = selector => document.querySelector(selector);
const config = window.BLACK_INK_CONFIG || {};
const editor = $('#editor');
const titleInput = $('#documentTitle');
const highlightContent = $('#highlightContent');
const highlightLayer = $('#highlightLayer');
const toastElement = $('#toast');

let activeDocument = null;
let documentCache = [];
let autosaveTimer = null;
let titleSaveTimer = null;
let spellTimer = null;
let historyTimer = null;
let historyItems = [''];
let historyIndex = 0;
let historyGroupOldValue = '';
let activeCheckController = null;
let checkGeneration = 0;
let suggestions = [];
let ignoredSuggestions = new Set();
let onlineSpellEnabled = localStorage.getItem('blackink.onlineSpell') === 'true';
let supabaseClient = null;
let toastTimer = null;

const id = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `doc-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const now = () => Date.now();
const escapeFileName = value => (value || '이름 없는 이야기').replace(/[\\/:*?"<>|]/g, '_').trim() || '이름 없는 이야기';
const formatDate = timestamp => new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove('show'), 2500);
}

function setSaveState(state, message) {
  $('#saveStatus').textContent = message;
  const dot = $('#saveDot');
  dot.classList.toggle('busy', state === 'busy');
  dot.classList.toggle('error', state === 'error');
}

function newDocumentObject(title = '이름 없는 이야기', content = '') {
  return { id: id(), title, content, createdAt: now(), updatedAt: now() };
}

function resetHistory(content) {
  historyItems = [content];
  historyIndex = 0;
  clearTimeout(historyTimer);
  historyTimer = null;
  historyGroupOldValue = content;
  updateHistoryButtons();
}

function updateHistoryButtons() {
  $('#undoButton').disabled = !historyTimer && historyIndex <= 0;
  $('#redoButton').disabled = !!historyTimer || historyIndex >= historyItems.length - 1;
  $('#undoButton').style.opacity = $('#undoButton').disabled ? '.38' : '1';
  $('#redoButton').style.opacity = $('#redoButton').disabled ? '.38' : '1';
}

function beginHistoryGroup() {
  if (historyTimer) {
    clearTimeout(historyTimer);
  } else {
    historyGroupOldValue = historyItems[historyIndex];
  }
  historyTimer = setTimeout(commitHistoryGroup, 650);
  updateHistoryButtons();
}

function commitHistoryGroup() {
  if (!historyTimer) return;
  clearTimeout(historyTimer);
  historyTimer = null;
  const current = editor.value;
  if (current !== historyItems[historyIndex]) {
    historyItems = historyItems.slice(0, historyIndex + 1);
    historyItems.push(current);
    const cap = Number(config.MAX_HISTORY_ITEMS) || 120;
    if (historyItems.length > cap) historyItems.shift();
    historyIndex = historyItems.length - 1;
  }
  historyGroupOldValue = current;
  updateHistoryButtons();
}

function flushHistoryGroup() {
  if (historyTimer) commitHistoryGroup();
}

function applyEditorValue(value, cursor = null) {
  editor.value = value;
  if (cursor !== null) editor.setSelectionRange(cursor, cursor);
  updateCounts();
  renderHighlights();
  scheduleSave();
  scheduleSpellCheck();
}

function undo() {
  if (historyTimer) {
    clearTimeout(historyTimer);
    historyTimer = null;
    editor.value = historyGroupOldValue;
  } else if (historyIndex > 0) {
    historyIndex -= 1;
    editor.value = historyItems[historyIndex];
  } else return;
  ignoredSuggestions.clear();
  resetHistoryPointerAfterUndo();
  updateCounts(); renderHighlights(); scheduleSave(); scheduleSpellCheck(); editor.focus();
}

function resetHistoryPointerAfterUndo() {
  if (historyIndex < historyItems.length - 1) {
    // Keep redo states available; the next completed edit truncates the branch.
  }
  updateHistoryButtons();
}

function redo() {
  if (historyTimer) commitHistoryGroup();
  if (historyIndex >= historyItems.length - 1) return;
  historyIndex += 1;
  editor.value = historyItems[historyIndex];
  historyGroupOldValue = editor.value;
  ignoredSuggestions.clear();
  updateCounts(); renderHighlights(); scheduleSave(); scheduleSpellCheck(); editor.focus(); updateHistoryButtons();
}

function updateCounts() {
  const text = editor.value;
  const chars = Array.from(text).length;
  const words = text.trim() ? text.trim().split(/\s+/u).length : 0;
  $('#charCount').textContent = `${chars.toLocaleString('ko-KR')}자`;
  $('#wordCount').textContent = `${words.toLocaleString('ko-KR')}단어`;
}

function visibleSuggestions() {
  const sorted = suggestions
    .filter(item => Number.isFinite(item.start) && Number.isFinite(item.end) && item.start >= 0 && item.end > item.start && item.end <= editor.value.length)
    .filter(item => !ignoredSuggestions.has(`${item.start}:${item.end}:${item.text}`))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const result = [];
  let lastEnd = -1;
  for (const item of sorted) {
    if (item.start < lastEnd) continue;
    result.push(item);
    lastEnd = item.end;
  }
  return result;
}

function renderHighlights() {
  const text = editor.value;
  const items = visibleSuggestions();
  highlightContent.replaceChildren();
  let cursor = 0;
  for (const item of items) {
    if (item.start > cursor) highlightContent.append(document.createTextNode(text.slice(cursor, item.start)));
    const mark = document.createElement('span');
    mark.className = `spell-mark ${item.type === 'spacing' ? 'spacing' : 'spelling'}`;
    mark.textContent = text.slice(item.start, item.end);
    highlightContent.append(mark);
    cursor = item.end;
  }
  if (cursor < text.length) highlightContent.append(document.createTextNode(text.slice(cursor)));
  if (!text.length) highlightContent.append(document.createTextNode(''));
  highlightLayer.scrollTop = editor.scrollTop;
  $('#spellingCount').textContent = items.filter(item => item.type !== 'spacing').length;
  $('#spacingCount').textContent = items.filter(item => item.type === 'spacing').length;
  $('#suggestionTotal').textContent = items.length;
  renderSuggestionList(items);
}

function renderSuggestionList(items) {
  const list = $('#suggestionList');
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-review';
    const icon = document.createElement('span'); icon.className = 'empty-icon'; icon.textContent = '✓';
    const text = document.createElement('span'); text.textContent = editor.value.trim() ? '현재 검사에서 제안된 내용이 없습니다. 문맥에 따라 추가 확인이 필요할 수 있습니다.' : '아직 제안이 없습니다. 문장을 입력하면 자동으로 확인합니다.';
    empty.append(icon, text); list.append(empty); return;
  }
  items.forEach((item, index) => {
    const card = document.createElement('article');
    card.className = `suggestion-card ${item.type === 'spacing' ? 'spacing' : ''}`;
    const accent = document.createElement('span'); accent.className = 'suggestion-accent';
    const main = document.createElement('div'); main.className = 'suggestion-main';
    const type = document.createElement('div'); type.className = 'suggestion-type'; type.textContent = item.type === 'spacing' ? 'SPACING · 띄어쓰기' : 'SPELLING · 맞춤법';
    const text = document.createElement('div'); text.className = 'suggestion-text';
    text.textContent = `“${item.text || editor.value.slice(item.start, item.end)}” → “${item.candidates?.[0] || '확인 필요'}”`;
    const reason = document.createElement('div'); reason.className = 'suggestion-reason'; reason.textContent = item.description || '제안된 표현을 문맥에 맞게 확인하세요.';
    main.append(type, text, reason);
    const actions = document.createElement('div'); actions.className = 'suggestion-actions';
    const ignore = document.createElement('button'); ignore.type = 'button'; ignore.textContent = '무시'; ignore.dataset.action = 'ignore'; ignore.dataset.index = String(index);
    const apply = document.createElement('button'); apply.type = 'button'; apply.textContent = '수정 적용'; apply.className = 'apply-suggestion'; apply.dataset.action = 'apply'; apply.dataset.index = String(index);
    actions.append(ignore, apply);
    card.append(accent, main, actions); list.append(card);
  });
}

function scheduleSave() {
  if (!activeDocument) return;
  setSaveState('busy', '저장 중…');
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(saveCurrentDocument, Number(config.AUTOSAVE_DELAY_MS) || 700);
}

async function saveCurrentDocument() {
  if (!activeDocument) return;
  clearTimeout(autosaveTimer);
  activeDocument.title = titleInput.value.trim() || '이름 없는 이야기';
  activeDocument.content = editor.value;
  activeDocument.updatedAt = now();
  try {
    if (activeDocument.fileHandle) {
      try {
        const permission = await activeDocument.fileHandle.queryPermission({ mode: 'readwrite' });
        if (permission === 'granted') await writeTextToHandle(activeDocument.fileHandle, activeDocument.content);
      } catch (fileError) {
        console.warn('TXT 파일 자동 저장을 건너뛰었습니다.', fileError);
      }
    }
    await LocalDocuments.save(activeDocument);
    localStorage.setItem('blackink.activeDocument', activeDocument.id);
    $('#updatedAt').textContent = `마지막 저장 ${formatDate(activeDocument.updatedAt)}`;
    setSaveState('saved', activeDocument.fileHandle ? 'TXT 파일 및 이 기기에 저장됨' : '이 기기에 저장됨');
    if ($('#documentDrawer').classList.contains('open')) await renderDocumentList();
  } catch (error) {
    setSaveState('error', '저장 실패');
    showToast(`로컬 저장에 실패했습니다: ${error.message}`);
  }
}

function scheduleTitleSave() {
  clearTimeout(titleSaveTimer);
  titleSaveTimer = setTimeout(async () => {
    if (!activeDocument) return;
    activeDocument.title = titleInput.value.trim() || '이름 없는 이야기';
    await saveCurrentDocument();
  }, 500);
}

function scheduleSpellCheck() {
  clearTimeout(spellTimer);
  const delay = Number(config.SPELLCHECK_DELAY_MS) || 1300;
  spellTimer = setTimeout(() => runSpellCheck(false), delay);
}

async function runSpellCheck(manual = true) {
  const text = editor.value;
  const generation = ++checkGeneration;
  if (activeCheckController) activeCheckController.abort();
  activeCheckController = new AbortController();
  if (manual) $('#checkMessage').textContent = '문장을 확인하고 있습니다…';
  else $('#checkMessage').textContent = onlineSpellEnabled ? '자동으로 문장을 확인하고 있습니다…' : '기본 규칙으로 문장을 확인하고 있습니다…';
  try {
    const result = await checkKoreanText(text, {
      online: onlineSpellEnabled,
      endpoint: config.SPELLCHECK_ENDPOINT || 'https://speller.town',
      signal: activeCheckController.signal
    });
    if (generation !== checkGeneration) return;
    suggestions = result.suggestions;
    ignoredSuggestions.clear();
    renderHighlights();
    if (result.onlineUsed) {
      $('#checkMessage').textContent = `온라인 한국어 검사 완료 · ${suggestions.length}개 제안`;
    } else {
      $('#checkMessage').textContent = `기기 내 기본 규칙 검사 완료 · ${suggestions.length}개 제안 · 전체 맞춤법 검사는 온라인 검사 설정이 필요합니다.`;
    }
  } catch (error) {
    if (error.name === 'AbortError' || generation !== checkGeneration) return;
    const localResult = await checkKoreanText(text, { online: false });
    suggestions = localResult.suggestions;
    renderHighlights();
    $('#checkMessage').textContent = '온라인 검사에 연결하지 못해 기기 내 기본 규칙만 표시했습니다.';
    if (manual) showToast('온라인 검사에 실패했습니다. 기본 규칙 검사를 표시합니다.');
  }
}

function applySuggestion(item) {
  const current = editor.value;
  const currentText = current.slice(item.start, item.end);
  if (item.text && currentText !== item.text) {
    showToast('문서가 변경되어 제안을 적용할 수 없습니다. 다시 검사해 주세요.');
    return;
  }
  const replacement = item.candidates?.[0];
  if (!replacement) return;
  beginHistoryGroup();
  const next = current.slice(0, item.start) + replacement + current.slice(item.end);
  const caret = item.start + replacement.length;
  editor.value = next;
  editor.focus(); editor.setSelectionRange(caret, caret);
  suggestions = suggestions.filter(other => other !== item);
  updateCounts(); renderHighlights(); scheduleSave(); scheduleSpellCheck();
  showToast('교정 제안을 적용했습니다.');
}

function ignoreSuggestion(item) {
  ignoredSuggestions.add(`${item.start}:${item.end}:${item.text}`);
  renderHighlights();
}

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function writeTextToHandle(handle, text) {
  const writable = await handle.createWritable();
  await writable.write('\uFEFF' + text);
  await writable.close();
}

async function saveAsTxt() {
  const filename = `${escapeFileName(titleInput.value)}.txt`;
  try {
    if ('showSaveFilePicker' in window) {
      let handle = activeDocument?.fileHandle;
      if (handle) {
        const permission = await handle.requestPermission({ mode: 'readwrite' });
        if (permission !== 'granted') throw new Error('선택한 TXT 파일에 쓸 수 있는 권한이 없습니다.');
      } else {
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: '텍스트 파일', accept: { 'text/plain': ['.txt'] } }]
        });
        const permission = await handle.requestPermission({ mode: 'readwrite' });
        if (permission !== 'granted') throw new Error('파일 저장 권한을 허용해 주세요.');
        if (activeDocument) activeDocument.fileHandle = handle;
      }
      await writeTextToHandle(handle, editor.value);
      if (activeDocument) {
        activeDocument.fileName = handle.name || filename;
        await saveCurrentDocument();
      }
      $('#fileLabel').textContent = handle.name || filename;
      showToast(`${handle.name || filename} 파일에 저장했습니다.`);
    } else {
      // Browsers without the File System Access API use a normal TXT download.
      downloadFile(filename, '\uFEFF' + editor.value);
      await saveCurrentDocument();
      showToast(`${filename} 파일을 다운로드했습니다.`);
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    showToast(error.message || 'TXT 파일 저장에 실패했습니다.');
  }
}

async function readTextFile(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.slice(3));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch {
    try { return new TextDecoder('euc-kr').decode(bytes); }
    catch { throw new Error('파일 인코딩을 읽을 수 없습니다. UTF-8 TXT 파일을 사용해 주세요.'); }
  }
}

async function openTxtFile(file, fileHandle = null) {
  if (!file) return;
  try {
    const content = await readTextFile(file);
    const title = file.name.replace(/\.txt$/i, '') || '가져온 이야기';
    activeDocument = newDocumentObject(title, content);
    if (fileHandle) { activeDocument.fileHandle = fileHandle; activeDocument.fileName = fileHandle.name || file.name; }
    await LocalDocuments.save(activeDocument);
    localStorage.setItem('blackink.activeDocument', activeDocument.id);
    titleInput.value = activeDocument.title;
    editor.value = content;
    $('#fileLabel').textContent = fileHandle?.name || file.name;
    $('#updatedAt').textContent = `가져옴 ${formatDate(activeDocument.updatedAt)}`;
    resetHistory(content); suggestions = []; ignoredSuggestions.clear(); updateCounts(); renderHighlights(); scheduleSave(); runSpellCheck(false);
    showToast('TXT 파일을 열었습니다. 로컬 문서로 보관합니다.');
  } catch (error) { showToast(error.message || '파일을 열지 못했습니다.'); }
}

async function createNewDocument() {
  const name = window.prompt('새 문서의 제목을 입력하세요.', '새 이야기');
  if (name === null) return;
  await saveCurrentDocument();
  activeDocument = newDocumentObject(name.trim() || '이름 없는 이야기');
  await LocalDocuments.save(activeDocument);
  localStorage.setItem('blackink.activeDocument', activeDocument.id);
  titleInput.value = activeDocument.title; editor.value = ''; $('#fileLabel').textContent = '로컬 문서';
  $('#updatedAt').textContent = `생성 ${formatDate(activeDocument.createdAt)}`;
  resetHistory(''); suggestions = []; ignoredSuggestions.clear(); updateCounts(); renderHighlights();
  closeDrawer(); editor.focus(); showToast('새 문서를 만들었습니다.');
}

async function loadDocument(doc) {
  if (!doc) return;
  await saveCurrentDocument();
  activeDocument = doc;
  titleInput.value = doc.title || '이름 없는 이야기';
  editor.value = doc.content || '';
  localStorage.setItem('blackink.activeDocument', doc.id);
  $('#fileLabel').textContent = '로컬 문서';
  $('#updatedAt').textContent = `마지막 저장 ${formatDate(doc.updatedAt || now())}`;
  resetHistory(editor.value); suggestions = []; ignoredSuggestions.clear(); updateCounts(); renderHighlights();
  closeDrawer(); editor.focus(); scheduleSpellCheck();
}

async function deleteDocument(docId) {
  if (documentCache.length <= 1) { showToast('마지막 문서는 삭제할 수 없습니다.'); return; }
  if (!window.confirm('이 문서를 이 브라우저의 로컬 저장소에서 삭제할까요?')) return;
  await LocalDocuments.remove(docId);
  if (activeDocument?.id === docId) {
    const remaining = (await LocalDocuments.list())[0];
    await loadDocument(remaining);
  }
  await renderDocumentList(); showToast('문서를 삭제했습니다.');
}

async function renderDocumentList() {
  documentCache = await LocalDocuments.list();
  const list = $('#documentList'); list.replaceChildren();
  documentCache.forEach(doc => {
    const row = document.createElement('div');
    row.className = `document-item ${doc.id === activeDocument?.id ? 'active' : ''}`;
    const open = document.createElement('button'); open.type = 'button'; open.style.cssText = 'flex:1;min-width:0;text-align:left;border:0;background:transparent;color:inherit;padding:0';
    const name = document.createElement('strong'); name.textContent = doc.title || '이름 없는 이야기';
    const meta = document.createElement('small'); meta.textContent = `${formatDate(doc.updatedAt)} · ${(doc.content || '').length.toLocaleString('ko-KR')}자`;
    open.append(name, meta); open.addEventListener('click', () => loadDocument(doc));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'delete-doc'; remove.title = '문서 삭제'; remove.textContent = '×'; remove.addEventListener('click', () => deleteDocument(doc.id));
    row.append(open, remove); list.append(row);
  });
  if (!documentCache.length) {
    const empty = document.createElement('p'); empty.className = 'muted-small'; empty.textContent = '저장된 문서가 없습니다.'; list.append(empty);
  }
}

function openDrawer() {
  $('#documentDrawer').classList.add('open'); $('#documentDrawer').setAttribute('aria-hidden', 'false'); $('#drawerBackdrop').classList.add('show'); renderDocumentList();
}
function closeDrawer() {
  $('#documentDrawer').classList.remove('open'); $('#documentDrawer').setAttribute('aria-hidden', 'true'); $('#drawerBackdrop').classList.remove('show');
}

async function exportBackup() {
  const docs = await LocalDocuments.list();
  const payload = { app: 'BLACK INK', version: 1, exportedAt: new Date().toISOString(), documents: docs };
  downloadFile(`BLACK-INK-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
  showToast(`${docs.length}개 문서를 백업했습니다.`);
}

async function importBackupFile(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.documents)) throw new Error('BLACK INK 백업 파일이 아닙니다.');
    const imported = data.documents.filter(item => item && typeof item.content === 'string').map(item => ({
      id: typeof item.id === 'string' ? item.id : id(),
      title: typeof item.title === 'string' ? item.title : '가져온 이야기',
      content: item.content,
      createdAt: Number(item.createdAt) || now(),
      updatedAt: Number(item.updatedAt) || now()
    }));
    const existing = await LocalDocuments.list();
    const map = new Map(existing.map(doc => [doc.id, doc]));
    imported.forEach(doc => map.set(doc.id, doc));
    await LocalDocuments.replaceAll([...map.values()]);
    const newest = imported.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (newest) await loadDocument(newest);
    await renderDocumentList(); showToast(`${imported.length}개 문서를 가져왔습니다.`);
  } catch (error) { showToast(error.message || '백업 파일을 가져오지 못했습니다.'); }
}

function setOnlineSpell(enabled) {
  onlineSpellEnabled = enabled;
  localStorage.setItem('blackink.onlineSpell', String(enabled));
  $('#onlineCheckButton').setAttribute('aria-pressed', String(enabled));
  $('#onlineCheckButton').innerHTML = `<span class="toggle-indicator"></span> 온라인 검사 ${enabled ? '켜짐' : '꺼짐'}`;
  $('#settingsOnlineButton').textContent = enabled ? '사용 중지' : '사용 설정';
  if (enabled) { runSpellCheck(true); showToast('온라인 검사를 켰습니다. 원고가 외부 검사 서비스로 전송됩니다.'); }
  else { runSpellCheck(false); showToast('온라인 검사를 껐습니다.'); }
}

function showOnlineConsent() {
  $('#onlineConsentDialog').showModal();
}

function openAccountDialog() {
  $('#accountDialog').showModal();
  const configured = Boolean(config.SUPABASE_URL && config.SUPABASE_ANON_KEY);
  $('#accountConfigNotice').textContent = configured
    ? 'Supabase 설정이 확인되었습니다. 이메일 로그인은 선택 사항이며 원고는 자동 업로드되지 않습니다.'
    : 'Supabase 연결 정보가 설정되지 않았습니다. 기본 로컬 편집 기능은 계정 없이 사용할 수 있습니다. js/config.js에 프로젝트 URL과 anon key를 입력하면 이메일 로그인을 사용할 수 있습니다.';
  $('#signInButton').disabled = !configured;
  $('#signUpButton').disabled = !configured;
  if (!configured) $('#accountMessage').textContent = '현재 로컬 모드로 사용 중입니다.';
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.supabase?.createClient) return resolve();
    const existing = document.querySelector(`script[data-library="${src}"]`);
    if (existing) { existing.addEventListener('load', resolve, { once: true }); existing.addEventListener('error', reject, { once: true }); return; }
    const script = document.createElement('script'); script.src = src; script.dataset.library = src;
    script.onload = resolve; script.onerror = () => reject(new Error('Supabase 라이브러리를 불러오지 못했습니다.'));
    document.head.append(script);
  });
}

async function getSupabaseClient() {
  if (supabaseClient) return supabaseClient;
  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) throw new Error('js/config.js에 Supabase URL과 anon key를 먼저 설정하세요.');
  await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js');
  if (!window.supabase?.createClient) throw new Error('Supabase 클라이언트를 초기화할 수 없습니다.');
  supabaseClient = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
  return supabaseClient;
}

async function signIn() {
  const email = $('#accountEmail').value.trim(); const password = $('#accountPassword').value;
  if (!email || !password) { $('#accountMessage').textContent = '이메일과 비밀번호를 입력하세요.'; return; }
  try {
    $('#accountMessage').textContent = '로그인 중…';
    const client = await getSupabaseClient();
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    $('#accountMessage').textContent = '로그인되었습니다. 원고는 로컬에만 저장됩니다.';
    $('#signOutButton').hidden = false; showToast('계정에 로그인했습니다.');
  } catch (error) { $('#accountMessage').textContent = error.message || '로그인에 실패했습니다.'; }
}

async function signUp() {
  const email = $('#accountEmail').value.trim(); const password = $('#accountPassword').value;
  if (!email || password.length < 6) { $('#accountMessage').textContent = '이메일과 6자 이상의 비밀번호를 입력하세요.'; return; }
  try {
    $('#accountMessage').textContent = '회원가입 중…';
    const client = await getSupabaseClient();
    const { data, error } = await client.auth.signUp({ email, password });
    if (error) throw error;
    $('#accountMessage').textContent = data.session ? '회원가입 및 로그인이 완료되었습니다.' : '가입 요청을 보냈습니다. 이메일 인증이 필요한 경우 메일함을 확인하세요.';
    $('#signOutButton').hidden = !data.session;
  } catch (error) { $('#accountMessage').textContent = error.message || '회원가입에 실패했습니다.'; }
}

async function signOut() {
  try {
    if (!supabaseClient) return;
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;
    $('#accountMessage').textContent = '로그아웃되었습니다. 로컬 문서는 이 기기에 그대로 남아 있습니다.';
    $('#signOutButton').hidden = true;
  } catch (error) { $('#accountMessage').textContent = error.message || '로그아웃에 실패했습니다.'; }
}

function bindEvents() {
  editor.addEventListener('input', () => {
    beginHistoryGroup(); ignoredSuggestions.clear(); suggestions = [];
    updateCounts(); renderHighlights(); scheduleSave(); scheduleSpellCheck();
  });
  editor.addEventListener('scroll', () => { highlightLayer.scrollTop = editor.scrollTop; highlightLayer.scrollLeft = editor.scrollLeft; });
  editor.addEventListener('compositionstart', () => { clearTimeout(spellTimer); });
  editor.addEventListener('compositionend', () => scheduleSpellCheck());
  titleInput.addEventListener('input', scheduleTitleSave);

  $('#undoButton').addEventListener('click', undo);
  $('#redoButton').addEventListener('click', redo);
  $('#openButton').addEventListener('click', async () => {
    if ('showOpenFilePicker' in window) {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [{ description: '텍스트 파일', accept: { 'text/plain': ['.txt'] } }]
        });
        const file = await handle.getFile();
        await openTxtFile(file, handle);
      } catch (error) { if (error.name !== 'AbortError') showToast(error.message || '파일을 열지 못했습니다.'); }
    } else $('#fileInput').click();
  });
  $('#fileInput').addEventListener('change', event => openTxtFile(event.target.files?.[0]));
  $('#saveTxtButton').addEventListener('click', saveAsTxt);
  $('#checkNowButton').addEventListener('click', () => runSpellCheck(true));
  $('#onlineCheckButton').addEventListener('click', () => onlineSpellEnabled ? setOnlineSpell(false) : showOnlineConsent());
  $('#acceptOnlineButton').addEventListener('click', () => { $('#onlineConsentDialog').close(); setOnlineSpell(true); });
  $('#declineOnlineButton').addEventListener('click', () => { $('#onlineConsentDialog').close(); setOnlineSpell(false); });
  $('#settingsButton').addEventListener('click', () => $('#settingsDialog').showModal());
  $('#settingsOnlineButton').addEventListener('click', () => { $('#settingsDialog').close(); onlineSpellEnabled ? setOnlineSpell(false) : showOnlineConsent(); });
  $('#documentsButton').addEventListener('click', openDrawer);
  $('#closeDrawer').addEventListener('click', closeDrawer);
  $('#drawerBackdrop').addEventListener('click', closeDrawer);
  $('#newDocumentButton').addEventListener('click', createNewDocument);
  $('#exportBackupButton').addEventListener('click', exportBackup);
  $('#importBackupButton').addEventListener('click', () => $('#backupInput').click());
  $('#backupInput').addEventListener('change', event => importBackupFile(event.target.files?.[0]));
  $('#suggestionList').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]'); if (!button) return;
    const item = visibleSuggestions()[Number(button.dataset.index)]; if (!item) return;
    if (button.dataset.action === 'apply') applySuggestion(item); else ignoreSuggestion(item);
  });
  $('#accountButton').addEventListener('click', openAccountDialog);
  $('#settingsAccountButton').addEventListener('click', () => { $('#settingsDialog').close(); openAccountDialog(); });
  $('#signInButton').addEventListener('click', signIn);
  $('#signUpButton').addEventListener('click', signUp);
  $('#signOutButton').addEventListener('click', signOut);

  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault(); event.shiftKey ? redo() : undo();
    } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault(); redo();
    } else if ((event.ctrlKey || event.metaKey) && key === 's') {
      event.preventDefault(); saveAsTxt();
    } else if ((event.ctrlKey || event.metaKey) && key === 'o') {
      event.preventDefault(); $('#fileInput').click();
    }
  });
  window.addEventListener('beforeunload', () => { if (activeDocument) { activeDocument.title = titleInput.value; activeDocument.content = editor.value; activeDocument.updatedAt = now(); LocalDocuments.save(activeDocument); } });
}

async function initialize() {
  try {
    const docs = await LocalDocuments.list();
    const activeId = localStorage.getItem('blackink.activeDocument');
    activeDocument = docs.find(doc => doc.id === activeId) || docs[0] || newDocumentObject();
    if (!docs.length) await LocalDocuments.save(activeDocument);
    titleInput.value = activeDocument.title || '이름 없는 이야기';
    editor.value = activeDocument.content || '';
    $('#updatedAt').textContent = `마지막 저장 ${formatDate(activeDocument.updatedAt || now())}`;
    $('#fileLabel').textContent = '로컬 문서';
    localStorage.setItem('blackink.activeDocument', activeDocument.id);
    resetHistory(editor.value); updateCounts(); renderHighlights();
    $('#onlineCheckButton').setAttribute('aria-pressed', String(onlineSpellEnabled));
    $('#onlineCheckButton').innerHTML = `<span class="toggle-indicator"></span> 온라인 검사 ${onlineSpellEnabled ? '켜짐' : '꺼짐'}`;
    $('#settingsOnlineButton').textContent = onlineSpellEnabled ? '사용 중지' : '사용 설정';
    setSaveState('saved', '이 기기에 저장됨');
    bindEvents();
    if (editor.value.trim()) scheduleSpellCheck();
  } catch (error) {
    setSaveState('error', '로컬 저장소 확인 필요');
    showToast(`초기화 오류: ${error.message}`);
    bindEvents();
  }
}

initialize();
