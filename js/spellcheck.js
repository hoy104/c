let lastOnlineRequestAt = 0;

const LOCAL_RULES = [
  { pattern: /어떻해/g, replacement: '어떡해', type: 'spelling', reason: '‘어떡해’는 ‘어떻게 해’가 줄어든 표현입니다.' },
  { pattern: /왠만하면/g, replacement: '웬만하면', type: 'spelling', reason: '표준어는 ‘웬만하면’입니다.' },
  { pattern: /웬지/g, replacement: '왠지', type: 'spelling', reason: '‘왜인지’가 줄어든 말은 ‘왠지’입니다.' },
  { pattern: /몇일/g, replacement: '며칠', type: 'spelling', reason: '날짜를 뜻하는 표준어는 ‘며칠’입니다.' },
  { pattern: /어의없/g, replacement: '어이없', type: 'spelling', reason: '표준어는 ‘어이없다’입니다.' },
  { pattern: /금새/g, replacement: '금세', type: 'spelling', reason: '‘지금 바로’의 뜻은 ‘금세’입니다.' },
  { pattern: /깨끗히/g, replacement: '깨끗이', type: 'spelling', reason: '표준어는 ‘깨끗이’입니다.' },
  { pattern: /설레임/g, replacement: '설렘', type: 'spelling', reason: '명사형 표준어는 ‘설렘’입니다.' },
  { pattern: /됬([다어고지는데])/g, replacement: '됐$1', type: 'spelling', reason: '‘되었-’의 준말은 ‘됐-’입니다.' },
  { pattern: /할수있/g, replacement: '할 수 있', type: 'spacing', reason: '‘수’는 의존 명사이므로 앞말과 띄어 씁니다.' },
  { pattern: /될수있/g, replacement: '될 수 있', type: 'spacing', reason: '‘수’는 의존 명사이므로 앞말과 띄어 씁니다.' },
  { pattern: /한참동안/g, replacement: '한참 동안', type: 'spacing', reason: '‘한참’과 ‘동안’은 띄어 씁니다.' },
  { pattern: /그럴수/g, replacement: '그럴 수', type: 'spacing', reason: '‘수’는 의존 명사이므로 앞말과 띄어 씁니다.' }
];

function classifySuggestion(original, candidate) {
  if (original.replace(/\s/g, '') === candidate.replace(/\s/g, '') && original !== candidate) return 'spacing';
  return 'spelling';
}

function localSuggestions(text) {
  const found = [];
  for (const rule of LOCAL_RULES) {
    rule.pattern.lastIndex = 0;
    let match;
    while ((match = rule.pattern.exec(text)) !== null) {
      const replacement = match[0].replace(new RegExp(rule.pattern.source), rule.replacement);
      found.push({
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        candidates: [replacement],
        description: rule.reason,
        type: rule.type,
        source: 'local'
      });
      if (!match[0].length) rule.pattern.lastIndex++;
    }
  }
  return found;
}

function waitForRateLimit(signal) {
  const intervalMs = 6200; // Keeps use below the public API's 10 requests/minute limit.
  if (signal?.aborted) return Promise.reject(new DOMException('검사가 취소되었습니다.', 'AbortError'));
  const waitMs = Math.max(0, intervalMs - (Date.now() - lastOnlineRequestAt));
  if (waitMs === 0) { lastOnlineRequestAt = Date.now(); return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      cleanup();
      if (signal?.aborted) return reject(new DOMException('검사가 취소되었습니다.', 'AbortError'));
      lastOnlineRequestAt = Date.now();
      resolve();
    }, waitMs);
    const onAbort = () => { clearTimeout(timer); cleanup(); reject(new DOMException('검사가 취소되었습니다.', 'AbortError')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function postSpellChunk(endpoint, text, signal) {
  await waitForRateLimit(signal);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ text }),
    signal
  });
  if (!response.ok) throw new Error(`검사 서비스 응답 오류 (${response.status})`);
  const data = await response.json();
  if (!data || !Array.isArray(data.suggestions)) throw new Error('검사 서비스 응답 형식이 올바르지 않습니다.');
  return data.suggestions;
}

function splitText(text, maxLength = 5000) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxLength, text.length);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end);
      if (newline > start + Math.floor(maxLength * 0.55)) end = newline + 1;
    }
    chunks.push({ start, text: text.slice(start, end) });
    start = end;
  }
  if (text.length === 0) chunks.push({ start: 0, text: '' });
  return chunks;
}

export async function checkKoreanText(text, { online = false, endpoint = 'https://speller.town', signal } = {}) {
  const local = localSuggestions(text);
  if (!online || !text.trim()) return { suggestions: local, onlineUsed: false };

  const remote = [];
  const chunks = splitText(text);
  for (const chunk of chunks) {
    if (!chunk.text.trim()) continue;
    const items = await postSpellChunk(endpoint, chunk.text, signal);
    for (const item of items) {
      const start = Number(item.start);
      const end = Number(item.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      // The API normalizes LF to CRLF before forwarding text to its upstream checker.
      // Correct offsets back to browser LF text when the upstream offsets include CR characters.
      const newlineCountBefore = offset => (chunk.text.slice(0, Math.max(0, offset)).match(/\n/g) || []).length;
      let correctedStart = Math.max(0, start - newlineCountBefore(start));
      let correctedEnd = Math.max(correctedStart, end - newlineCountBefore(end));
      let original = item.text || chunk.text.slice(correctedStart, correctedEnd);
      if (chunk.text.slice(correctedStart, correctedEnd) !== original && original) {
        const expected = correctedStart;
        let found = -1;
        let scan = Math.max(0, expected - 120);
        while ((scan = chunk.text.indexOf(original, scan)) !== -1 && scan <= expected + 120) {
          if (found === -1 || Math.abs(scan - expected) < Math.abs(found - expected)) found = scan;
          scan += 1;
        }
        if (found !== -1) { correctedStart = found; correctedEnd = found + original.length; }
        else original = chunk.text.slice(correctedStart, correctedEnd);
      }
      const candidates = Array.isArray(item.candidates) ? item.candidates.filter(value => typeof value === 'string' && value.trim()) : [];
      if (!candidates.length || correctedEnd <= correctedStart) continue;
      remote.push({
        start: chunk.start + correctedStart,
        end: chunk.start + correctedEnd,
        text: original,
        candidates,
        description: item.description || '표현을 다시 확인해 보세요.',
        type: classifySuggestion(original, candidates[0]),
        source: 'online'
      });
    }
  }
  const remoteKeys = new Set(remote.map(item => `${item.start}:${item.end}`));
  const merged = remote.concat(local.filter(item => !remoteKeys.has(`${item.start}:${item.end}`)));
  merged.sort((a, b) => a.start - b.start || a.end - b.end);
  return { suggestions: merged, onlineUsed: true };
}
