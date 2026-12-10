const STORAGE_SECRET_KEY = 'agy_remote_secret';
const STORAGE_URL_KEY = 'agy_remote_url';
const STORAGE_MODEL_KEY = 'agy_remote_model';
const STORAGE_CONV_KEY = 'agy_remote_conv';

const els = {
  statusBadge: document.getElementById('statusBadge'),
  terminal: document.getElementById('terminal'),
  runningBar: document.getElementById('runningBar'),
  attachedList: document.getElementById('attachedList'),
  fileInput: document.getElementById('fileInput'),
  uploadTarget: document.getElementById('uploadTarget'),
  modelSelect: document.getElementById('modelSelect'),
  conversationSelect: document.getElementById('conversationSelect'),
  refreshConvBtn: document.getElementById('refreshConvBtn'),
  uploadStatus: document.getElementById('uploadStatus'),
  promptForm: document.getElementById('promptForm'),
  promptInput: document.getElementById('promptInput'),
  micBtn: document.getElementById('micBtn'),
  sendBtn: document.getElementById('sendBtn'),
  chatsBtn: document.getElementById('chatsBtn'),
  chatsModal: document.getElementById('chatsModal'),
  chatsList: document.getElementById('chatsList'),
  newChatBtn: document.getElementById('newChatBtn'),
  cleanChatsBtn: document.getElementById('cleanChatsBtn'),
  refreshChatsModalBtn: document.getElementById('refreshChatsModalBtn'),
  closeChatsBtn: document.getElementById('closeChatsBtn'),
  filesBtn: document.getElementById('filesBtn'),
  filesModal: document.getElementById('filesModal'),
  filesList: document.getElementById('filesList'),
  refreshFilesBtn: document.getElementById('refreshFilesBtn'),
  closeFilesBtn: document.getElementById('closeFilesBtn'),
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
const jobEls = new Map();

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
    removeBtn.title = 'Eki kaldır';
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
  setStatus('connecting', 'Bağlanıyor...');

  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'auth', token: secret }));
  });

  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'auth_ok') {
        isAuthed = true;
        setStatus('online', 'Bağlı');
        appendLog('Sunucu bağlantısı ve kimlik doğrulaması başarılı.', 'system');
        loadAvailableModels();
        loadConversations();
        const activeConv = localStorage.getItem(STORAGE_CONV_KEY) || '';
        if (activeConv && activeConv !== '__continue__' && jobEls.size === 0) {
          loadConversationMessages(activeConv);
        }
      } else if (msg.type === 'sync') {
        handleJobSync(msg);
      } else if (msg.type === 'start') {
        currentStreamEl = null;
        if (msg.jobId) {
          const streamEl = document.createElement('div');
          streamEl.className = 'log-line log';
          els.terminal.appendChild(streamEl);
          currentStreamEl = streamEl;
          jobEls.set(msg.jobId, { streamEl, doneShown: false });
        }
        setRunning(true);
      } else if (msg.type === 'log') {
        if (msg.jobId && jobEls.has(msg.jobId)) {
          jobEls.get(msg.jobId).streamEl.textContent += msg.data;
          els.terminal.scrollTop = els.terminal.scrollHeight;
        } else {
          appendLog(msg.data, 'log');
        }
      } else if (msg.type === 'err') {
        appendLog(msg.data, 'err');
      } else if (msg.type === 'done') {
        setRunning(false);
        const entry = msg.jobId ? jobEls.get(msg.jobId) : null;
        if (!entry || !entry.doneShown) {
          if (entry) entry.doneShown = true;
          appendLog(`[Tamamlandı • Çıkış kodu: ${msg.code}]`, 'done');
        }
        if (msg.conversationId && (!els.conversationSelect || !els.conversationSelect.value)) {
          localStorage.setItem(STORAGE_CONV_KEY, msg.conversationId);
        }
        loadConversations();
      }
    } catch {
      appendLog(event.data, 'log');
    }
  });

  ws.addEventListener('close', (ev) => {
    isAuthed = false;
    setRunning(false);
    if (ev.code === 1008) {
      setStatus('offline', 'Yetkisiz erişim');
    } else {
      setStatus('offline', 'Bağlantı kesildi');
      reconnectTimer = setTimeout(connectWebSocket, 4000);
    }
  });

  ws.addEventListener('error', () => {
    setStatus('offline', 'Bağlantı hatası');
  });
}

function handleJobSync(msg) {
  const existing = jobEls.get(msg.jobId);
  const logText = (msg.chunks || [])
    .filter((c) => c.type === 'log')
    .map((c) => c.data)
    .join('');

  if (existing) {
    existing.streamEl.textContent = logText;
    if (!msg.running && !existing.doneShown) {
      existing.doneShown = true;
      appendLog(`[Tamamlandı • Çıkış kodu: ${msg.code ?? 0}]`, 'done');
    }
    setRunning(Boolean(msg.running));
    els.terminal.scrollTop = els.terminal.scrollHeight;
    return;
  }

  if (msg.prompt) {
    appendLog(`> ${msg.prompt}${msg.model ? ` [${msg.model}]` : ''}`, 'user');
  }
  const streamEl = document.createElement('div');
  streamEl.className = 'log-line log';
  streamEl.textContent = logText;
  els.terminal.appendChild(streamEl);
  currentStreamEl = streamEl;

  const errText = (msg.chunks || [])
    .filter((c) => c.type === 'err')
    .map((c) => c.data)
    .join('');
  if (errText) {
    appendLog(errText, 'err');
  }

  const doneShown = !msg.running;
  jobEls.set(msg.jobId, { streamEl, doneShown });
  if (doneShown) {
    appendLog(`[Tamamlandı • Çıkış kodu: ${msg.code ?? 0}]`, 'done');
  }
  setRunning(Boolean(msg.running));
  els.terminal.scrollTop = els.terminal.scrollHeight;
}

async function loadConversationMessages(convId) {
  const secret = getSecret();
  if (!secret || !convId || convId === '__continue__') return;
  try {
    const res = await fetch(`${getBaseUrl()}/conversations/${encodeURIComponent(convId)}/messages`, {
      headers: { Authorization: `Bearer ${secret}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const msgs = data.messages || [];
    if (msgs.length === 0) {
      appendLog('Bu sohbete ait kayıtlı mesaj bulunamadı (panel üzerinden yeni gönderdikleriniz kaydedilir).', 'system');
      return;
    }
    currentStreamEl = null;
    msgs.forEach((m) => {
      if (m.role === 'user') appendLog(`> ${m.text}`, 'user');
      else if (m.role === 'err') appendLog(m.text, 'err');
      else {
        currentStreamEl = null;
        appendLog(m.text, 'log');
      }
    });
    currentStreamEl = null;
  } catch {
    // Sessizce gec
  }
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
    els.modelSelect.innerHTML = '<option value="">Model: Varsayılan</option>';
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
    // Sessizce varsayılan modelde kal
  }
}

if (els.modelSelect) {
  els.modelSelect.addEventListener('change', () => {
    const val = els.modelSelect.value;
    if (val) localStorage.setItem(STORAGE_MODEL_KEY, val);
    else localStorage.removeItem(STORAGE_MODEL_KEY);
  });
}

async function loadConversations() {
  const secret = getSecret();
  if (!secret) return [];
  try {
    const res = await fetch(`${getBaseUrl()}/conversations`, {
      headers: { Authorization: `Bearer ${secret}` }
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = data.conversations || [];
    if (els.conversationSelect) {
      const savedConv = localStorage.getItem(STORAGE_CONV_KEY) || '';
      els.conversationSelect.innerHTML =
        '<option value="">Sohbet: Yeni</option><option value="__continue__">Son Sohbete Devam Et</option>';
      list.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.id;
        const title = c.title || c.label || c.id;
        opt.textContent = title.length > 44 ? `${title.slice(0, 41)}...` : title;
        els.conversationSelect.appendChild(opt);
      });
      if (savedConv) {
        els.conversationSelect.value = savedConv;
      }
    }
    return list;
  } catch {
    return [];
  }
}

function selectConversation(id, label) {
  if (els.conversationSelect) {
    els.conversationSelect.value = id;
  }
  if (id) localStorage.setItem(STORAGE_CONV_KEY, id);
  else localStorage.removeItem(STORAGE_CONV_KEY);

  currentStreamEl = null;
  jobEls.clear();
  els.terminal.innerHTML = '';
  appendLog(`[Aktif Sohbet: ${label}]`, 'system');
  if (id && id !== '__continue__') {
    loadConversationMessages(id);
  }
}

async function renderChatsModal() {
  if (!getSecret()) {
    els.chatsList.textContent = 'Önce Ayarlar bölümünden AGENT_SECRET girin.';
    return;
  }
  els.chatsList.textContent = 'Yükleniyor...';
  const list = await loadConversations();
  els.chatsList.innerHTML = '';

  const activeId = localStorage.getItem(STORAGE_CONV_KEY) || '';

  const continueRow = document.createElement('div');
  continueRow.className = 'file-item';
  continueRow.innerHTML =
    '<div class="file-meta"><div class="file-name">Son Sohbete Devam Et (--continue)</div><div class="file-size">En son kaldığınız yerden devam eder</div></div>';
  const contBtn = document.createElement('button');
  contBtn.type = 'button';
  contBtn.className = 'btn-sm warn';
  contBtn.textContent = activeId === '__continue__' ? 'Seçili' : 'Seç';
  contBtn.addEventListener('click', () => {
    selectConversation('__continue__', 'Son Sohbete Devam Et');
    els.chatsModal.classList.add('hidden');
  });
  continueRow.appendChild(contBtn);
  els.chatsList.appendChild(continueRow);

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'file-size';
    empty.textContent = 'Kayıtlı sohbet bulunamadı.';
    els.chatsList.appendChild(empty);
    return;
  }

  list.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'file-item';

    const meta = document.createElement('div');
    meta.className = 'file-meta';
    const titleEl = document.createElement('div');
    titleEl.className = 'file-name';
    titleEl.textContent = c.title || c.id;
    const subEl = document.createElement('div');
    subEl.className = 'file-size';
    subEl.textContent = [c.modified, c.size].filter(Boolean).join(' • ') || c.id;
    meta.appendChild(titleEl);
    meta.appendChild(subEl);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = activeId === c.id ? 'btn-sm warn' : 'btn-sm success';
    btn.textContent = activeId === c.id ? 'Seçili' : 'Devam Et';
    btn.addEventListener('click', () => {
      selectConversation(c.id, c.title || c.id);
      els.chatsModal.classList.add('hidden');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-sm danger';
    delBtn.textContent = 'Sil';
    delBtn.addEventListener('click', async () => {
      if (!confirm(`"${c.title || c.id}" sohbeti silinsin mi?`)) return;
      try {
        const res = await fetch(`${getBaseUrl()}/conversations/${encodeURIComponent(c.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${getSecret()}` }
        });
        if (!res.ok) throw new Error('Silme başarısız');
        if (localStorage.getItem(STORAGE_CONV_KEY) === c.id) {
          selectConversation('', 'Yeni Sohbet');
        }
        renderChatsModal();
      } catch (err) {
        appendLog(`Sohbet silme hatası: ${err.message}`, 'err');
      }
    });

    actions.appendChild(btn);
    actions.appendChild(delBtn);
    row.appendChild(meta);
    row.appendChild(actions);
    els.chatsList.appendChild(row);
  });
}

if (els.chatsBtn) {
  els.chatsBtn.addEventListener('click', () => {
    els.chatsModal.classList.remove('hidden');
    renderChatsModal();
  });
}
if (els.newChatBtn) {
  els.newChatBtn.addEventListener('click', () => {
    selectConversation('', 'Yeni Sohbet');
    els.chatsModal.classList.add('hidden');
  });
}
if (els.cleanChatsBtn) {
  els.cleanChatsBtn.addEventListener('click', async () => {
    if (!confirm('En yeni 5 sohbet korunup daha eskiler kalıcı olarak silinsin mi?')) return;
    try {
      const res = await fetch(`${getBaseUrl()}/conversations/clean`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${getSecret()}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ keepRecent: 5 })
      });
      if (!res.ok) throw new Error('Temizleme başarısız');
      selectConversation('', 'Yeni Sohbet');
      renderChatsModal();
    } catch (err) {
      appendLog(`Sohbet temizleme hatası: ${err.message}`, 'err');
    }
  });
}
if (els.refreshChatsModalBtn) {
  els.refreshChatsModalBtn.addEventListener('click', renderChatsModal);
}
if (els.closeChatsBtn) {
  els.closeChatsBtn.addEventListener('click', () => {
    els.chatsModal.classList.add('hidden');
  });
}

if (els.conversationSelect) {
  els.conversationSelect.addEventListener('change', () => {
    const val = els.conversationSelect.value;
    const label = els.conversationSelect.options[els.conversationSelect.selectedIndex]?.textContent || 'Yeni Sohbet';
    selectConversation(val, label);
  });
}

if (els.refreshConvBtn) {
  els.refreshConvBtn.addEventListener('click', loadConversations);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function downloadWorkspaceFile(relPath, fileName) {
  const secret = getSecret();
  if (!secret) return;
  try {
    const res = await fetch(`${getBaseUrl()}/download?path=${encodeURIComponent(relPath)}`, {
      headers: { Authorization: `Bearer ${secret}` }
    });
    if (!res.ok) throw new Error('İndirme başarısız');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'dosya';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    appendLog(`Dosya indirme hatası: ${err.message}`, 'err');
  }
}

async function loadWorkspaceFiles() {
  const secret = getSecret();
  if (!secret) {
    els.filesList.textContent = 'Önce Ayarlar bölümünden AGENT_SECRET girin.';
    return;
  }
  els.filesList.textContent = 'Yükleniyor...';
  try {
    const res = await fetch(`${getBaseUrl()}/files`, {
      headers: { Authorization: `Bearer ${secret}` }
    });
    if (!res.ok) throw new Error('Dosyalar alınamadı');
    const data = await res.json();
    els.filesList.innerHTML = '';

    const renderSection = (title, items) => {
      const h = document.createElement('div');
      h.className = 'files-section-title';
      h.textContent = title;
      els.filesList.appendChild(h);

      if (!items || items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'file-size';
        empty.textContent = 'Dosya yok';
        els.filesList.appendChild(empty);
        return;
      }

      items.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'file-item';

        const meta = document.createElement('div');
        meta.className = 'file-meta';
        const nameEl = document.createElement('div');
        nameEl.className = 'file-name';
        nameEl.textContent = f.relativePath;
        const sizeEl = document.createElement('div');
        sizeEl.className = 'file-size';
        sizeEl.textContent = formatBytes(f.size ?? 0);
        meta.appendChild(nameEl);
        meta.appendChild(sizeEl);

        const actions = document.createElement('div');
        actions.className = 'file-actions';

        const attachBtn = document.createElement('button');
        attachBtn.type = 'button';
        attachBtn.className = 'btn-sm warn';
        attachBtn.textContent = 'Ekle';
        attachBtn.addEventListener('click', () => {
          if (!attachedFiles.includes(f.relativePath)) {
            attachedFiles.push(f.relativePath);
            renderAttachments();
          }
          els.filesModal.classList.add('hidden');
        });

        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn-sm success';
        dlBtn.textContent = 'İndir';
        dlBtn.addEventListener('click', () => downloadWorkspaceFile(f.relativePath, f.name));

        actions.appendChild(attachBtn);
        actions.appendChild(dlBtn);
        row.appendChild(meta);
        row.appendChild(actions);
        els.filesList.appendChild(row);
      });
    };

    renderSection('Workspace (~/workspace)', data.workspace);
    renderSection('Agent Gelen Kutusu (.agent-inbox)', data.inbox);
  } catch (err) {
    els.filesList.textContent = `Hata: ${err.message}`;
  }
}

if (els.filesBtn) {
  els.filesBtn.addEventListener('click', () => {
    els.filesModal.classList.remove('hidden');
    loadWorkspaceFiles();
  });
}
if (els.refreshFilesBtn) {
  els.refreshFilesBtn.addEventListener('click', loadWorkspaceFiles);
}
if (els.closeFilesBtn) {
  els.closeFilesBtn.addEventListener('click', () => {
    els.filesModal.classList.add('hidden');
  });
}

async function handleFileUpload(files) {
  if (!files || files.length === 0) return;
  const secret = getSecret();
  if (!secret) {
    appendLog('Dosya yüklemek için önce Ayarlar bölümünden AGENT_SECRET girin.', 'err');
    return;
  }

  const target = els.uploadTarget.value;
  const formData = new FormData();
  formData.append('target', target);
  for (const file of files) {
    formData.append('files', file);
  }

  els.uploadStatus.textContent = 'Yükleniyor...';
  try {
    const res = await fetch(`${getBaseUrl()}/upload?target=${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
      body: formData
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Yükleme başarısız');
    }

    data.files.forEach((f) => {
      const pathToAttach = f.extractedPath || f.relativePath;
      if (target === 'agent' && pathToAttach && !attachedFiles.includes(pathToAttach)) {
        attachedFiles.push(pathToAttach);
      }
      const extra = f.extracted ? ` (ZIP açıldı → ${f.extractedPath})` : '';
      appendLog(`Yüklendi [${f.target}]: ${f.relativePath}${extra}`, 'system');
    });
    renderAttachments();
    els.uploadStatus.textContent = `${data.files.length} dosya yüklendi`;
  } catch (err) {
    els.uploadStatus.textContent = 'Hata!';
    appendLog(`Yükleme hatası: ${err.message}`, 'err');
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
    appendLog('Sunucuya bağlı değilsiniz. Lütfen Ayarlar kısmından bağlantıyı kontrol edin.', 'err');
    return;
  }

  const selectedModel = els.modelSelect ? els.modelSelect.value : '';
  const selectedConv = els.conversationSelect ? els.conversationSelect.value : '';
  appendLog(`> ${prompt}${selectedModel ? ` [${selectedModel}]` : ''}`, 'user');
  ws.send(
    JSON.stringify({
      prompt,
      attachedFiles,
      model: selectedModel || undefined,
      conversationId: selectedConv || undefined
    })
  );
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

// Modal dışına tıklayınca kapat
[els.chatsModal, els.filesModal, els.settingsModal].forEach((modal) => {
  if (!modal) return;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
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
      appendLog('Bu tarayıcı sesli komutu (Web Speech API) desteklemiyor.', 'err');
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
      els.micBtn.title = 'Dinleniyor... Durdurmak için dokunun';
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
        appendLog(`Mikrofon hatası: ${event.error}`, 'err');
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

// Ekran kilidi acildiginda veya sekme one geldiginde baglanti kopmussa aninda yeniden baglan
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && getSecret()) {
    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      connectWebSocket();
    }
  }
});

if (getSecret()) {
  connectWebSocket();
} else {
  els.settingsModal.classList.remove('hidden');
}
