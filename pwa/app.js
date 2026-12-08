const STORAGE_SECRET_KEY = 'agy_remote_secret';
const STORAGE_URL_KEY = 'agy_remote_url';
const STORAGE_MODEL_KEY = 'agy_remote_model';

const els = {
  statusBadge: document.getElementById('statusBadge'),
  terminal: document.getElementById('terminal'),
  runningBar: document.getElementById('runningBar'),
  attachedList: document.getElementById('attachedList'),
  fileInput: document.getElementById('fileInput'),
  uploadTarget: document.getElementById('uploadTarget'),
  modelSelect: document.getElementById('modelSelect'),
  uploadStatus: document.getElementById('uploadStatus'),
  promptForm: document.getElementById('promptForm'),
  promptInput: document.getElementById('promptInput'),
  micBtn: document.getElementById('micBtn'),
  sendBtn: document.getElementById('sendBtn'),
  clearBtn: document.getElementById('clearBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsModal: document.getElementById('settingsModal'),
  serverUrlInput: document.getElementById('serverUrlInput'),
  secretInput: document.getElementById('secretInput'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  approveBtn: document.getElementById('approveBtn'),
  rejectBtn: document.getElementById('rejectBtn'),
  cancelBtn: document.getElementById('cancelBtn')
};

let ws = null;
let isAuthed = false;
let attachedFiles = [];
let reconnectTimer = null;
let currentStreamEl = null;

function getBaseUrl() {
  const saved = (localStorage.getItem(STORAGE_URL_KEY) || '').trim();
  return saved ? saved.replace(/\/+$/, '') : window.location.origin;
}

function getSecret() {
  return (localStorage.getItem(STORAGE_SECRET_KEY) || '').trim();
}

function setStatus(state, text) {
  els.statusBadge.className = `status-badge ${state}`;
  els.statusBadge.textContent = text;
}

function appendLog(text, kind = 'log') {
  if (kind === 'log') {
    if (!currentStreamEl) {
      currentStreamEl = document.createElement('div');
      currentStreamEl.className = 'log-line log';
      els.terminal.appendChild(currentStreamEl);
    }
    currentStreamEl.textContent += text;
    els.terminal.scrollTop = els.terminal.scrollHeight;
    return;
  }

  currentStreamEl = null;
  const div = document.createElement('div');
  div.className = `log-line ${kind}`;
  div.textContent = text;
  els.terminal.appendChild(div);
  els.terminal.scrollTop = els.terminal.scrollHeight;
}

function setRunning(running) {
  els.runningBar.classList.toggle('hidden', !running);
  els.sendBtn.disabled = running;
}

function renderAttachments() {
  els.attachedList.innerHTML = '';
  if (attachedFiles.length === 0) {
    els.attachedList.classList.add('hidden');
    return;
  }
  els.attachedList.classList.remove('hidden');
  attachedFiles.forEach((relPath, idx) => {
    const pill = document.createElement('span');
    pill.className = 'attached-pill';
    pill.textContent = relPath;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.textContent = '×';
    removeBtn.title = 'Eki kaldir';
    removeBtn.addEventListener('click', () => {
      attachedFiles.splice(idx, 1);
      renderAttachments();
    });
    pill.appendChild(removeBtn);
    els.attachedList.appendChild(pill);
  });
}

function connectWebSocket() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  const secret = getSecret();
  if (!secret) {
    setStatus('offline', 'Anahtar girilmedi');
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    ws.close();
  }

  isAuthed = false;
  const baseUrl = getBaseUrl();
  const wsUrl = baseUrl.replace(/^http/i, 'ws') + '/ws';
  setStatus('connecting', 'Baglaniyor...');

  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'auth', token: secret }));
  });

  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'auth_ok') {
        isAuthed = true;
        setStatus('online', 'Bagli');
        appendLog('Sunucu baglantisi ve kimlik dogrulamasi basarili.', 'system');
        loadAvailableModels();
      } else if (msg.type === 'start') {
        currentStreamEl = null;
        setRunning(true);
      } else if (msg.type === 'log') {
        appendLog(msg.data, 'log');
      } else if (msg.type === 'err') {
        appendLog(msg.data, 'err');
      } else if (msg.type === 'done') {
        setRunning(false);
        appendLog(`[Tamamlandi - Cikis kodu: ${msg.code}]`, 'done');
      }
    } catch {
      appendLog(event.data, 'log');
    }
  });

  ws.addEventListener('close', (ev) => {
    isAuthed = false;
    setRunning(false);
    if (ev.code === 1008) {
      setStatus('offline', 'Yetkisiz erisim');
    } else {
      setStatus('offline', 'Baglanti kesildi');
      reconnectTimer = setTimeout(connectWebSocket, 4000);
    }
  });

  ws.addEventListener('error', () => {
    setStatus('offline', 'Baglanti hatasi');
  });
}

async function loadAvailableModels() {
  const secret = getSecret();
  if (!secret || !els.modelSelect) return;
  try {
    const res = await fetch(`${getBaseUrl()}/models`, {
      headers: { Authorization: `Bearer ${secret}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const savedModel = localStorage.getItem(STORAGE_MODEL_KEY) || '';
    els.modelSelect.innerHTML = '<option value="">Model: Varsayilan</option>';
    (data.models || []).forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label || m.id;
      els.modelSelect.appendChild(opt);
    });
    if (savedModel) {
      els.modelSelect.value = savedModel;
    }
  } catch {
    // Sessizce varsayilan modelde kal
  }
}

if (els.modelSelect) {
  els.modelSelect.addEventListener('change', () => {
    const val = els.modelSelect.value;
    if (val) localStorage.setItem(STORAGE_MODEL_KEY, val);
    else localStorage.removeItem(STORAGE_MODEL_KEY);
  });
}

async function handleFileUpload(files) {
  if (!files || files.length === 0) return;
  const secret = getSecret();
  if (!secret) {
    appendLog('Dosya yuklemek icin once Ayarlar bolumunden AGENT_SECRET girin.', 'err');
    return;
  }

  const target = els.uploadTarget.value;
  const formData = new FormData();
  formData.append('target', target);
  for (const file of files) {
    formData.append('files', file);
  }

  els.uploadStatus.textContent = 'Yukleniyor...';
  try {
    const res = await fetch(`${getBaseUrl()}/upload?target=${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
      body: formData
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Yukleme basarisiz');
    }

    data.files.forEach((f) => {
      const pathToAttach = f.extractedPath || f.relativePath;
      if (target === 'agent' && pathToAttach && !attachedFiles.includes(pathToAttach)) {
        attachedFiles.push(pathToAttach);
      }
      const extra = f.extracted ? ` (ZIP acildi -> ${f.extractedPath})` : '';
      appendLog(`Yuklendi [${f.target}]: ${f.relativePath}${extra}`, 'system');
    });
    renderAttachments();
    els.uploadStatus.textContent = `${data.files.length} dosya yuklendi`;
  } catch (err) {
    els.uploadStatus.textContent = 'Hata!';
    appendLog(`Yukleme hatasi: ${err.message}`, 'err');
  } finally {
    els.fileInput.value = '';
    setTimeout(() => {
      els.uploadStatus.textContent = '';
    }, 3500);
  }
}

els.promptForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const prompt = els.promptInput.value.trim();
  if (!prompt) return;

  if (!ws || ws.readyState !== WebSocket.OPEN || !isAuthed) {
    appendLog('Sunucuya bagli degilsiniz. Lutfen Ayarlar kismindan baglantiyi kontrol edin.', 'err');
    return;
  }

  const selectedModel = els.modelSelect ? els.modelSelect.value : '';
  appendLog(`> ${prompt}${selectedModel ? ` [${selectedModel}]` : ''}`, 'user');
  ws.send(JSON.stringify({ prompt, attachedFiles, model: selectedModel || undefined }));
  els.promptInput.value = '';
  attachedFiles = [];
  renderAttachments();
});

els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    els.promptForm.requestSubmit();
  }
});

els.fileInput.addEventListener('change', (e) => handleFileUpload(e.target.files));

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    els.promptInput.value = chip.dataset.prompt || '';
    els.promptInput.focus();
  });
});

els.clearBtn.addEventListener('click', () => {
  currentStreamEl = null;
  els.terminal.innerHTML = '';
});

els.approveBtn.addEventListener('click', () => {
  if (ws && isAuthed) ws.send(JSON.stringify({ type: 'stdin', data: 'y\n' }));
});

els.rejectBtn.addEventListener('click', () => {
  if (ws && isAuthed) ws.send(JSON.stringify({ type: 'stdin', data: 'n\n' }));
});

els.cancelBtn.addEventListener('click', () => {
  if (ws && isAuthed) ws.send(JSON.stringify({ type: 'cancel' }));
});

els.settingsBtn.addEventListener('click', () => {
  els.serverUrlInput.value = localStorage.getItem(STORAGE_URL_KEY) || '';
  els.secretInput.value = localStorage.getItem(STORAGE_SECRET_KEY) || '';
  els.settingsModal.classList.remove('hidden');
});

els.closeSettingsBtn.addEventListener('click', () => {
  els.settingsModal.classList.add('hidden');
});

els.saveSettingsBtn.addEventListener('click', () => {
  const urlVal = els.serverUrlInput.value.trim();
  const secretVal = els.secretInput.value.trim();
  if (urlVal) localStorage.setItem(STORAGE_URL_KEY, urlVal);
  else localStorage.removeItem(STORAGE_URL_KEY);

  if (secretVal) localStorage.setItem(STORAGE_SECRET_KEY, secretVal);
  else localStorage.removeItem(STORAGE_SECRET_KEY);

  els.settingsModal.classList.add('hidden');
  connectWebSocket();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// Sesli Komut (Web Speech API)
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let isListening = false;
let basePromptBeforeSpeech = '';

if (els.micBtn) {
  els.micBtn.addEventListener('click', () => {
    if (!SpeechRecognition) {
      appendLog('Bu tarayici sesli komutu (Web Speech API) desteklemiyor.', 'err');
      return;
    }

    if (isListening && recognition) {
      recognition.stop();
      return;
    }

    recognition = new SpeechRecognition();
    recognition.lang = 'tr-TR';
    recognition.interimResults = true;
    recognition.continuous = false;

    basePromptBeforeSpeech = els.promptInput.value.trim();

    recognition.onstart = () => {
      isListening = true;
      els.micBtn.classList.add('listening');
      els.micBtn.title = 'Dinleniyor... Durdurmak icin dokunun';
    };

    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      const prefix = basePromptBeforeSpeech ? `${basePromptBeforeSpeech} ` : '';
      els.promptInput.value = `${prefix}${transcript.trim()}`;
    };

    recognition.onerror = (event) => {
      if (event.error !== 'aborted') {
        appendLog(`Mikrofon hatasi: ${event.error}`, 'err');
      }
    };

    recognition.onend = () => {
      isListening = false;
      els.micBtn.classList.remove('listening');
      els.micBtn.title = 'Sesli Komut';
      els.promptInput.focus();
    };

    recognition.start();
  });
}

if (getSecret()) {
  connectWebSocket();
} else {
  els.settingsModal.classList.remove('hidden');
}
