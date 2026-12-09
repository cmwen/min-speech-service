const DB_NAME = 'min-speech-notes-v1';
const STORE_NAME = 'recordings';
const DB_VERSION = 1;

const state = {
  db: null,
  items: [],
  mediaRecorder: null,
  stream: null,
  chunks: [],
  recordingStartedAt: 0,
  timer: null,
  syncing: false,
  audioUrls: new Map(),
  saveTimers: new Map(),
};

const ids = {
  languageHint: document.getElementById('language-hint'),
  networkStatus: document.getElementById('network-status'),
  noteQueue: document.getElementById('note-queue'),
  queueSummary: document.getElementById('queue-summary'),
  recordButton: document.getElementById('record-button'),
  recorderStatus: document.getElementById('recorder-status'),
  recordingTime: document.getElementById('recording-time'),
  stopButton: document.getElementById('stop-button'),
  syncButton: document.getElementById('sync-button'),
  targetLanguage: document.getElementById('target-language'),
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

const setStatus = (message, isError = false) => {
  ids.recorderStatus.textContent = message;
  ids.recorderStatus.classList.toggle('error', isError);
};

const formatDuration = (durationMs) => {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(
    seconds % 60,
  ).padStart(2, '0')}`;
};

const formatDate = (timestamp) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));

const requestToPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const openDatabase = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const getItems = async () => {
  const transaction = state.db.transaction(STORE_NAME, 'readonly');
  const items = await requestToPromise(
    transaction.objectStore(STORE_NAME).getAll(),
  );
  return items.sort((a, b) => b.createdAt - a.createdAt);
};

const saveItem = (item) => {
  const transaction = state.db.transaction(STORE_NAME, 'readwrite');
  return requestToPromise(transaction.objectStore(STORE_NAME).put(item));
};

const deleteItem = (id) => {
  const transaction = state.db.transaction(STORE_NAME, 'readwrite');
  return requestToPromise(transaction.objectStore(STORE_NAME).delete(id));
};

const refreshItems = async () => {
  state.items = await getItems();
  renderQueue();
};

const revokeAudioUrls = () => {
  for (const url of state.audioUrls.values()) {
    URL.revokeObjectURL(url);
  }
  state.audioUrls.clear();
};

const statusLabel = (item) => {
  if (item.status === 'complete') return 'Ready';
  if (item.status === 'uploading') return 'Uploading';
  if (item.status === 'processing') return 'Translating';
  if (item.status === 'error') return 'Needs retry';
  return 'Waiting to sync';
};

const renderNote = (item) => {
  const audioUrl = URL.createObjectURL(item.blob);
  state.audioUrls.set(item.id, audioUrl);
  const hasTranscript = Boolean(item.transcript?.trim());
  const retryAction =
    item.status === 'error'
      ? `<button class="quiet-button" type="button" data-action="retry" data-id="${item.id}">Retry</button>`
      : '';
  const errorMessage = item.error
    ? `<p class="note-error">${escapeHtml(item.error)}</p>`
    : '';
  const translated = item.translatedText
    ? `<div class="note-field"><label for="translated-${item.id}">Translation</label><textarea id="translated-${item.id}" readonly>${escapeHtml(item.translatedText)}</textarea></div>`
    : '';
  const scriptText =
    item.rewrittenText || item.cleanedText || item.transcript || '';
  const script = scriptText
    ? `<div class="note-field"><label for="script-${item.id}">Clean script</label><textarea id="script-${item.id}" data-field="rewrittenText" data-id="${item.id}">${escapeHtml(scriptText)}</textarea></div>`
    : '';
  const transcript = hasTranscript
    ? `<div class="note-field"><label for="transcript-${item.id}">Transcript</label><textarea id="transcript-${item.id}" data-field="transcript" data-id="${item.id}">${escapeHtml(item.transcript)}</textarea><small>Edit the transcript if you want to keep a cleaner script.</small></div>`
    : '';

  return `<article class="note-card">
    <div class="note-header">
      <div><p class="note-title">Voice note</p><p class="note-time">${escapeHtml(formatDate(item.createdAt))} · ${formatDuration(item.durationMs)}</p></div>
      <span class="note-status ${item.status === 'complete' ? 'complete' : item.status === 'error' ? 'error' : ''}">${statusLabel(item)}</span>
    </div>
    <audio controls preload="metadata" src="${audioUrl}"></audio>
    ${errorMessage}
    <div class="note-fields">
      ${transcript}
      ${script}
      ${translated}
      <div class="note-field"><label for="notes-${item.id}">Your notes</label><textarea id="notes-${item.id}" data-field="notes" data-id="${item.id}" placeholder="Add an idea, action, or reminder…">${escapeHtml(item.notes)}</textarea></div>
    </div>
    <div class="note-actions actions">
      ${retryAction}
      <button class="quiet-button danger-button" type="button" data-action="delete" data-id="${item.id}">Delete</button>
    </div>
  </article>`;
};

const renderQueue = () => {
  revokeAudioUrls();
  const pendingCount = state.items.filter(
    (item) => item.status !== 'complete',
  ).length;
  ids.queueSummary.textContent =
    state.items.length === 0
      ? 'Nothing captured yet.'
      : `${state.items.length} ${state.items.length === 1 ? 'note' : 'notes'} · ${pendingCount ? `${pendingCount} waiting to sync` : 'all synced'}`;

  if (state.items.length === 0) {
    ids.noteQueue.innerHTML =
      '<div class="empty-state">Your next idea can start here. Tap record and talk naturally.</div>';
    return;
  }

  ids.noteQueue.innerHTML = state.items.map(renderNote).join('');
};

const updateNetworkState = () => {
  const online = navigator.onLine;
  ids.networkStatus.textContent = online ? 'Online' : 'Offline · saved locally';
  ids.networkStatus.classList.toggle('complete', online);
};

const updateTimer = () => {
  ids.recordingTime.textContent = formatDuration(
    Date.now() - state.recordingStartedAt,
  );
};

const chooseMimeType = () => {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return (
    candidates.find(
      (mimeType) =>
        typeof MediaRecorder.isTypeSupported !== 'function' ||
        MediaRecorder.isTypeSupported(mimeType),
    ) || ''
  );
};

const fileExtensionFor = (mimeType) => {
  if (mimeType.includes('mp4')) return 'mp4';
  if (mimeType.includes('ogg')) return 'ogg';
  return 'webm';
};

const startRecording = async () => {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    setStatus('Microphone recording is not available in this browser.', true);
    return;
  }

  try {
    state.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.chunks = [];
    const mimeType = chooseMimeType();
    state.mediaRecorder = new MediaRecorder(
      state.stream,
      mimeType ? { mimeType } : undefined,
    );
    state.mediaRecorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) state.chunks.push(event.data);
    });
    state.mediaRecorder.addEventListener('stop', finishRecording, {
      once: true,
    });
    state.mediaRecorder.start();
    state.recordingStartedAt = Date.now();
    state.timer = window.setInterval(updateTimer, 250);
    ids.recordButton.disabled = true;
    ids.recordButton.classList.add('recording');
    ids.recordButton.textContent = 'Recording…';
    ids.stopButton.disabled = false;
    setStatus('Recording locally. You can stay offline.');
  } catch (error) {
    state.stream?.getTracks().forEach((track) => {
      track.stop();
    });
    state.stream = null;
    setStatus(
      error instanceof Error ? error.message : 'Unable to start recording.',
      true,
    );
  }
};

const stopRecording = () => {
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
};

const finishRecording = async () => {
  window.clearInterval(state.timer);
  state.timer = null;
  updateTimer();
  state.stream?.getTracks().forEach((track) => {
    track.stop();
  });
  state.stream = null;
  const mimeType = state.mediaRecorder?.mimeType || 'audio/webm';
  const blob = new Blob(state.chunks, { type: mimeType });
  state.mediaRecorder = null;
  state.chunks = [];
  ids.recordButton.disabled = false;
  ids.recordButton.classList.remove('recording');
  ids.recordButton.textContent = 'Start recording';
  ids.stopButton.disabled = true;
  ids.recordingTime.textContent = '00:00';

  if (blob.size === 0) {
    setStatus('No audio was captured. Please try again.', true);
    return;
  }

  const id =
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await saveItem({
    id,
    blob,
    createdAt: Date.now(),
    durationMs: Date.now() - state.recordingStartedAt,
    filename: `voice-note-${id}.${fileExtensionFor(mimeType)}`,
    mimeType,
    language: ids.languageHint.value.trim(),
    targetLanguage: ids.targetLanguage.value.trim() || 'en',
    status: 'pending',
    transcript: '',
    notes: '',
  });
  await refreshItems();
  setStatus(
    navigator.onLine
      ? 'Saved. Syncing transcription and translation…'
      : 'Saved on this device. It will sync when you are back online.',
  );
  syncQueue();
};

const fetchJson = async (url, init) => {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(data?.error || `Request failed for ${url}`);
  return data;
};

const transcribe = async (item) => {
  const body = new FormData();
  body.append('file', item.blob, item.filename || 'voice-note.webm');
  if (item.language) body.append('language', item.language);
  return fetchJson('/v1/audio/transcriptions', { method: 'POST', body });
};

const processText = async (item, input) =>
  fetchJson('/v1/text/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input,
      language: item.language || undefined,
      targetLanguage: item.targetLanguage || 'en',
    }),
  });

const syncQueue = async () => {
  if (state.syncing || !navigator.onLine || !state.db) return;
  state.syncing = true;
  ids.syncButton.disabled = true;
  try {
    for (const originalItem of [...state.items].reverse()) {
      if (originalItem.status === 'complete') continue;
      const item = { ...originalItem };
      try {
        if (!item.transcript?.trim()) {
          item.status = 'uploading';
          item.error = '';
          await saveItem(item);
          await refreshItems();
          const transcription = await transcribe(item);
          item.transcript = transcription.text;
        }

        if (!item.transcript?.trim())
          throw new Error('The speech service returned an empty transcript.');
        item.status = 'processing';
        item.error = '';
        await saveItem(item);
        await refreshItems();
        const result = await processText(item, item.transcript);
        Object.assign(item, {
          status: 'complete',
          detectedLanguage: result.detectedLanguage,
          intent: result.intent,
          cleanedText: result.cleanedText,
          rewrittenText: result.rewrittenText,
          translatedText: result.translatedText,
          error: '',
        });
        await saveItem(item);
        await refreshItems();
        setStatus('A note finished syncing.');
      } catch (error) {
        item.status = 'error';
        item.error = error instanceof Error ? error.message : 'Sync failed.';
        await saveItem(item);
        await refreshItems();
        setStatus(
          'Saved locally. Sync will retry when the service is available.',
          true,
        );
        break;
      }
    }
  } finally {
    state.syncing = false;
    ids.syncButton.disabled = false;
  }
};

const saveEditedField = (event) => {
  const field = event.target.closest('[data-field]');
  if (!field) return;
  const item = state.items.find(
    (candidate) => candidate.id === field.dataset.id,
  );
  if (!item) return;
  item[field.dataset.field] = field.value;
  window.clearTimeout(state.saveTimers.get(item.id));
  state.saveTimers.set(
    item.id,
    window.setTimeout(() => saveItem(item), 400),
  );
};

const handleQueueAction = async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const item = state.items.find(
    (candidate) => candidate.id === button.dataset.id,
  );
  if (!item) return;

  if (button.dataset.action === 'delete') {
    if (!window.confirm('Delete this voice note from this device?')) return;
    window.clearTimeout(state.saveTimers.get(item.id));
    state.saveTimers.delete(item.id);
    await deleteItem(item.id);
    await refreshItems();
    setStatus('Voice note deleted.');
  }

  if (button.dataset.action === 'retry') {
    item.status = item.transcript?.trim() ? 'processing' : 'pending';
    item.error = '';
    await saveItem(item);
    await refreshItems();
    syncQueue();
  }
};

const init = async () => {
  updateNetworkState();
  window.addEventListener('online', () => {
    updateNetworkState();
    syncQueue();
  });
  window.addEventListener('offline', updateNetworkState);
  ids.recordButton.addEventListener('click', startRecording);
  ids.stopButton.addEventListener('click', stopRecording);
  ids.syncButton.addEventListener('click', syncQueue);
  ids.noteQueue.addEventListener('click', handleQueueAction);
  ids.noteQueue.addEventListener('input', saveEditedField);

  try {
    state.db = await openDatabase();
    state.items = await getItems();
    for (const item of state.items) {
      if (item.status === 'uploading' || item.status === 'processing') {
        item.status = 'pending';
        await saveItem(item);
      }
    }
    await refreshItems();
    syncQueue();
    window.setInterval(syncQueue, 30_000);
  } catch {
    setStatus(
      'This browser could not open local storage, so recording is unavailable.',
      true,
    );
  }
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

init();
