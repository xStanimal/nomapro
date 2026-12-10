if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const STORAGE_KEY = 'notenmanager_pro_v2';
const LEGACY_KEY = 'notenmanager_pro_v1';
const SNAPSHOTS_KEY = 'notenmanager_pro_snapshots_v2';
const SB_CONFIG_KEY = 'notenmanager_sb_config_v2';
const AI_CONFIG_KEY = 'notenmanager_ai_config_v1';
const TABLE_NAME = 'notenmanager_data';

const CAT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#e11d48'];
const SUBCLASS_STYLES = [
  { bg: '#dbeafe', fg: '#1e40af' },
  { bg: '#fce7f3', fg: '#9d174d' },
  { bg: '#dcfce7', fg: '#166534' },
  { bg: '#fef3c7', fg: '#92400e' },
  { bg: '#f3e8ff', fg: '#6b21a8' }
];

let state = {
  activeCourseId: null,
  privacyMode: false,
  subClassFilter: 'ALL',
  sortMode: 'name',
  updatedAt: 0,
  courses: [],
  timetable: [],
  lessons: []
};

let supabaseClient = null;
let currentUser = null;
let masterKey = '';
let pendingEncryptedPayload = null;
let pushTimer = null;
let isSyncing = false;
let lastSnapshotTime = 0;

let editingCourse = false;
let editingAssessmentId = null;
let editingStudentId = null;

let currentMondayStr = getMondayISO(new Date());
let editingLessonDraft = null;
let viewingAttachmentIndex = -1;
let showSolutions = true;
let activeAiLessonId = null;
let showPoints = false;

const AI_DEFAULT_MODEL = 'gemini-4-hydrogen';

const AI_MODEL_OPTIONS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (empfohlen)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (stärkste Stufe, ggf. Billing nötig)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (schnell, nur einfache Aufgaben)' }
];

const AI_THINKING_OPTIONS = [
  { id: 'medium', label: 'Mittel (schneller, günstiger)' },
  { id: 'high', label: 'Hoch (Standard, beste Balance)' },
  { id: 'xhigh', label: 'Sehr hoch (langsam, nur wenn Hoch nicht reicht)' }
];

const AI_BLOCK_TYPES = ['info', 'luecke', 'zuordnung', 'auswahl', 'freitext', 'fehlersuche', 'sonstige'];
const AI_BLOCK_TYPE_LABELS = {
  info: 'Infokasten', luecke: 'Lückentext', zuordnung: 'Zuordnung', auswahl: 'Ankreuzen',
  freitext: 'Schreibaufgabe', fehlersuche: 'Fehlersuche', sonstige: 'Aufgabe'
};
const AI_LINE_TYPES = ['freitext', 'fehlersuche'];   // nur hier werden Schreiblinien gedruckt
const AI_POINT_PRESETS = ['test', 'exam'];            // nur hier sind Punkte standardmäßig an

const AI_FIGURE_SCHEMA = {
  type: 'object',
  description: 'Optionale Grafik zur Aufgabe. Die App zeichnet sie aus den Daten in specJson.',
  properties: {
    kind: { type: 'string', enum: Object.keys(FIGURE_KINDS) },
    size: { type: 'string', enum: ['small', 'medium', 'large'] },
    caption: { type: 'string', description: 'Kurze Bildunterschrift, darf leer sein.' },
    specJson: { type: 'string', description: 'Die Grafikdaten als JSON-Text im Format des gewählten kind.' }
  },
  required: ['kind', 'specJson']
};

const AI_WORKSHEET_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    notes: {
      type: 'string',
      description: 'Kurze Annahmen oder Hinweise an die Lehrkraft, z. B. wenn Informationen fehlten. Leer lassen, wenn nichts zu sagen ist.'
    },
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Kurze Überschrift, z. B. "Aufgabe 1: Lückentext". Keine Punkte im Label.' },
          type: { type: 'string', enum: AI_BLOCK_TYPES },
          points: { type: 'integer', description: 'Punkte für diese Aufgabe, 0 wenn keine Bepunktung gewünscht ist.' },
          html: { type: 'string', description: 'Aufgabenstellung als einfaches HTML.' },
          lines: { type: 'integer', description: 'Anzahl Schreiblinien, nur bei freitext/fehlersuche, sonst 0.' },
          minutes: { type: 'integer', description: 'Geschätzte Bearbeitungszeit dieser Aufgabe in Minuten für eine durchschnittliche Schülerin bzw. einen durchschnittlichen Schüler.' },
          solutionHtml: { type: 'string', description: 'Vollständige Musterlösung bzw. Erwartungshorizont.' },
          figure: AI_FIGURE_SCHEMA
        },
        required: ['label', 'type', 'html', 'solutionHtml']
      }
    }
  },
  required: ['title', 'blocks']
};

function uid(prefix = 'id') {
  return prefix + '_' + Math.random().toString(36).slice(2, 9);
}

/* =========================================================
   DATUM & KALENDERWOCHEN-HELFER
   ========================================================= */
function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseISODate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function getMondayISO(dateObj) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const day = d.getDay();
  const diff = (day === 0 ? -6 : 1 - day);
  d.setDate(d.getDate() + diff);
  return toISODate(d);
}

function addDaysISO(iso, days) {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

function getISOWeekNumber(dateObj) {
  const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function formatGermanDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/* =========================================================
   E2E VERSCHLÜSSELUNG (AES-256-GCM)
   ========================================================= */
function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBuf(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function deriveAesKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw', enc.encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 150000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptStateObject(plainObj, passphrase) {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(passphrase, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(plainObj));
  const cipherBuf = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoded);
  return {
    e2e: true,
    v: 1,
    updatedAt: plainObj.updatedAt || Date.now(),
    salt: bufToBase64(salt),
    iv: bufToBase64(iv),
    ciphertext: bufToBase64(cipherBuf)
  };
}

async function decryptStateObject(envelope, passphrase) {
  const salt = new Uint8Array(base64ToBuf(envelope.salt));
  const iv = new Uint8Array(base64ToBuf(envelope.iv));
  const cipherBuf = base64ToBuf(envelope.ciphertext);
  const aesKey = await deriveAesKey(passphrase, salt);
  const plainBuf = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipherBuf);
  const jsonStr = new TextDecoder().decode(plainBuf);
  return JSON.parse(jsonStr);
}

/* =========================================================
   STATE, STORAGE & CLOUD SYNC
   ========================================================= */
function createDefaultData() {
  const c1Id = uid('course');
  const cat1 = uid('cat'), cat2 = uid('cat');
  const a1 = uid('ass'), a2 = uid('ass'), a3 = uid('ass');
  const todayIso = toISODate(new Date());
  return {
    activeCourseId: c1Id,
    privacyMode: false,
    subClassFilter: 'ALL',
    sortMode: 'subClass',
    updatedAt: 1000,
    timetable: [
      { id: uid('tt'), dayOfWeek: 1, courseId: c1Id, slot: '3./4. Std.' },
      { id: uid('tt'), dayOfWeek: 4, courseId: c1Id, slot: '2. Std.' }
    ],
    lessons: [
      {
        id: uid('les'),
        courseId: c1Id,
        date: todayIso,
        slot: '3./4. Std.',
        topic: 'Einführung Simple Past & Lektüre-Einstieg',
        status: 'planned',
        tags: '#SimplePast, #Unit2',
        bookInfo: 'Access 2, S. 38 Nr. 1–2; Workbook S. 24',
        cloudLink: '',
        content: 'Einstieg: Bildimpuls Wochenende\nErarbeitung: Bildung regelmäßiger & unregelmäßiger Verben\nSicherung: Tandembogen',
        handover: 'Unregelmäßige Verben (go, see, have) nächste Stunde kurz abfragen',
        reflection: '',
        checklist: [{ text: 'Hausaufgabe S. 37 kontrollieren', done: false }],
        attachments: [],
        generatedMaterials: [],
        participationMode: 'symbols',
        participation: {}
      }
    ],
    courses: [
      {
        id: c1Id,
        name: 'Englisch 6a/6b',
        term: '2026/27 – 1. Hj.',
        scale: '1-6',
        categories: [
          { id: cat1, name: 'Schriftlich (Klassenarbeiten)', weight: 50, color: '#2563eb' },
          { id: cat2, name: 'Mündlich / Epochal', weight: 50, color: '#16a34a' }
        ],
        assessments: [
          { id: a1, title: 'Klassenarbeit 1', categoryId: cat1, weight: 1, date: '2026-10-15', mode: 'points', maxPoints: 40 },
          { id: a2, title: 'Epochalnote 1. Quartal', categoryId: cat2, weight: 1, date: '2026-11-10', mode: 'direct', maxPoints: 0 },
          { id: a3, title: 'Vokabeltest Unit 1', categoryId: cat2, weight: 0.25, date: '2026-11-18', mode: 'points', maxPoints: 20 }
        ],
        students: [
          { id: uid('stu'), name: 'Mustermann, Max', subClass: '6a', grades: { [a1]: '34', [a2]: '2+', [a3]: '18' } },
          { id: uid('stu'), name: 'Beispiel, Lena', subClass: '6b', grades: { [a1]: '37', [a2]: '1-', [a3]: '19' } }
        ]
      }
    ]
  };
}

function ensureStateCollections() {
  if (!Array.isArray(state.timetable)) state.timetable = [];
  if (!Array.isArray(state.lessons)) state.lessons = [];
  if (!Array.isArray(state.courses)) state.courses = [];
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.courses) && parsed.courses.length > 0) {
        state = { ...state, ...parsed };
        ensureStateCollections();
        if (!state.updatedAt) state.updatedAt = Date.now();
        return;
      }
    }
  } catch (e) {}
  state = createDefaultData();
  saveLocalOnly();
}

/* Speichert den Zustand im Browser. Gibt true zurück, wenn es geklappt hat.
   Ist der Speicher voll, werden zuerst alte Wiederherstellungspunkte geopfert
   (sie sind nur Kopien); reicht das nicht, erscheint eine deutliche Warnung. */
function saveLocalOnly() {
  let json;
  try {
    json = JSON.stringify(state);
  } catch (e) {
    reportLocalSaveFailure(e);
    return false;
  }
  let lastErr = null;
  let droppedSnapshots = 0;
  for (;;) {
    try {
      localStorage.setItem(STORAGE_KEY, json);
      if (droppedSnapshots) {
        showToast(droppedSnapshots === 1
          ? 'Speicher war voll: 1 älterer Wiederherstellungspunkt entfernt.'
          : `Speicher war voll: ${droppedSnapshots} ältere Wiederherstellungspunkte entfernt.`);
      }
      reportLocalSaveSuccess();
      return true;
    } catch (e) {
      lastErr = e;
      if (!isQuotaError(e) || !dropOldestSnapshot()) break;
      droppedSnapshots++;
    }
  }
  reportLocalSaveFailure(lastErr);
  return false;
}

function commitChange(immediatePush = false) {
  state.updatedAt = Date.now();
  const savedLocally = saveLocalOnly();
  if (savedLocally) createSnapshotIfDue();

  if (!supabaseClient || !currentUser) {
    setSyncPill(savedLocally ? 'warn' : 'error', savedLocally ? 'Nur lokal gespeichert' : 'Nicht gespeichert – Speicher voll');
    return;
  }
  if (!masterKey) {
    setSyncPill('warn', 'Master-Key fehlt (klicken)');
    return;
  }

  setSyncPill('syncing', 'Verschlüssele & speichere...');
  clearTimeout(pushTimer);
  if (immediatePush) {
    pushStateToCloud();
  } else {
    pushTimer = setTimeout(() => pushStateToCloud(), 800);
  }
}

function setSyncPill(mode, text) {
  const pill = document.getElementById('syncStatusPill');
  const label = document.getElementById('syncStatusText');
  pill.className = 'save-status ' + (mode || '');
  label.textContent = text;
}

function showCloudError(msg) {
  const box = document.getElementById('cloudErrorBox');
  if (!msg) {
    box.style.display = 'none';
    box.textContent = '';
  } else {
    box.style.display = 'block';
    box.textContent = msg;
  }
}

async function initSupabase() {
  let cfg = null;
  try { cfg = JSON.parse(localStorage.getItem(SB_CONFIG_KEY) || 'null'); } catch (e) {}
  if (!cfg || !cfg.url || !cfg.key) {
    setSyncPill('warn', 'Cloud nicht eingerichtet');
    return;
  }

  document.getElementById('sbUrlInput').value = cfg.url;
  document.getElementById('sbKeyInput').value = cfg.key;
  if (cfg.email) document.getElementById('sbEmailInput').value = cfg.email;
  if (cfg.masterKey) {
    masterKey = cfg.masterKey;
    document.getElementById('e2ePassInput').value = masterKey;
    document.getElementById('e2ePassConnectedInput').value = masterKey;
  }

  try {
    supabaseClient = window.supabase.createClient(cfg.url.trim(), cfg.key.trim());
    const { data: { session }, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (session && session.user) {
      currentUser = session.user;
      updateCloudModalUI();
      await syncOnStartupOrResume();
    } else {
      setSyncPill('warn', 'Bitte in Cloud anmelden');
    }
  } catch (err) {
    setSyncPill('error', 'Cloud-Verbindungsfehler');
    showCloudError('Verbindungsfehler: ' + (err.message || err));
  }
}

async function syncOnStartupOrResume() {
  if (!supabaseClient || !currentUser || isSyncing) return;
  isSyncing = true;
  setSyncPill('syncing', 'Gleiche Cloud ab...');

  try {
    const { data, error } = await supabaseClient
      .from(TABLE_NAME)
      .select('data, updated_at')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      isSyncing = false;
      if (!masterKey) {
        setSyncPill('warn', 'Master-Key festlegen');
        openSyncModal();
        return;
      }
      await pushStateToCloud(true);
      return;
    }

    const remoteEnvelope = data.data;
    let remoteState = null;
    let remoteTs = remoteEnvelope?.updatedAt || new Date(data.updated_at).getTime() || 0;

    if (remoteEnvelope && remoteEnvelope.e2e === true) {
      if (!masterKey) {
        pendingEncryptedPayload = remoteEnvelope;
        isSyncing = false;
        setSyncPill('warn', 'Daten gesperrt (Master-Key)');
        openModal('unlockModal');
        return;
      }
      try {
        remoteState = await decryptStateObject(remoteEnvelope, masterKey);
        remoteTs = remoteState.updatedAt || remoteTs;
      } catch (decErr) {
        pendingEncryptedPayload = remoteEnvelope;
        isSyncing = false;
        setSyncPill('error', 'Falscher Master-Key!');
        document.getElementById('unlockErrorMsg').style.display = 'block';
        document.getElementById('unlockErrorMsg').textContent = 'Das Daten-Passwort passt nicht zu den Cloud-Daten.';
        openModal('unlockModal');
        return;
      }
    } else {
      remoteState = remoteEnvelope;
    }

    const localTs = state.updatedAt || 0;

    if (remoteState && Array.isArray(remoteState.courses) && remoteState.courses.length > 0 && remoteTs > localTs) {
      state = { ...state, ...remoteState, updatedAt: remoteTs };
      ensureStateCollections();
      saveLocalOnly();
      renderAll();
      const t = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      setSyncPill('synced', `🔐 E2E-aktuell (${t})`);
      showToast('Verschlüsselter Stand geladen.');
    } else if (localTs > remoteTs && state.courses.length > 0) {
      isSyncing = false;
      await pushStateToCloud(true);
      return;
    } else {
      const t = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      setSyncPill('synced', `🔐 E2E-synchron (${t})`);
    }
    showCloudError('');
  } catch (err) {
    setSyncPill('error', 'Sync-Fehler (klicken)');
    showCloudError('Fehler beim Abruf: ' + (err.message || JSON.stringify(err)));
  } finally {
    isSyncing = false;
  }
}

async function pushStateToCloud(silent = false) {
  if (!supabaseClient || !currentUser || !masterKey || isSyncing) return;
  isSyncing = true;
  setSyncPill('syncing', 'Verschlüssele...');

  try {
    const encryptedEnvelope = await encryptStateObject(state, masterKey);
    const payload = {
      user_id: currentUser.id,
      data: encryptedEnvelope,
      updated_at: new Date(state.updatedAt || Date.now()).toISOString()
    };

    const { error } = await supabaseClient
      .from(TABLE_NAME)
      .upsert(payload, { onConflict: 'user_id' });

    if (error) throw error;

    const t = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setSyncPill('synced', `🔐 Gesichert (${t})`);
    showCloudError('');
    if (!silent) showToast('AES-256 verschlüsselt gespeichert.');
  } catch (err) {
    setSyncPill('error', 'Speicherfehler!');
    showCloudError('Speichern fehlgeschlagen: ' + (err.message || JSON.stringify(err)));
  } finally {
    isSyncing = false;
  }
}

async function submitUnlockKey() {
  const keyAttempt = document.getElementById('unlockKeyInput').value;
  const errEl = document.getElementById('unlockErrorMsg');
  if (!keyAttempt || !pendingEncryptedPayload) return;
  try {
    const decrypted = await decryptStateObject(pendingEncryptedPayload, keyAttempt);
    masterKey = keyAttempt;
    let cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(SB_CONFIG_KEY) || '{}'); } catch (e) {}
    saveSbConfig(cfg.url || '', cfg.key || '', cfg.email || '', masterKey);
    document.getElementById('e2ePassConnectedInput').value = masterKey;

    state = { ...state, ...decrypted };
    ensureStateCollections();
    saveLocalOnly();
    renderAll();
    errEl.style.display = 'none';
    pendingEncryptedPayload = null;
    closeModal('unlockModal');
    updateCloudModalUI();
    const t = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    setSyncPill('synced', `🔐 E2E-aktuell (${t})`);
    showToast('Erfolgreich entschlüsselt!');
  } catch (e) {
    errEl.style.display = 'block';
    errEl.textContent = 'Falsches Daten-Passwort.';
  }
}

async function updateMasterKeyAndSync() {
  const newKey = document.getElementById('e2ePassConnectedInput').value;
  if (!newKey || newKey.length < 4) return showCloudError('Mindestens 4 Zeichen erforderlich.');
  masterKey = newKey;
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem(SB_CONFIG_KEY) || '{}'); } catch (e) {}
  saveSbConfig(cfg.url || '', cfg.key || '', cfg.email || '', masterKey);
  updateCloudModalUI();
  showCloudError('');
  await forcePushToCloud();
}

async function manualSyncNow() {
  if (!supabaseClient || !currentUser) return openSyncModal();
  await syncOnStartupOrResume();
}

async function forcePushToCloud() {
  state.updatedAt = Date.now();
  saveLocalOnly();
  await pushStateToCloud(false);
}

async function forcePullFromCloud() {
  state.updatedAt = 0;
  await syncOnStartupOrResume();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && supabaseClient && currentUser) syncOnStartupOrResume();
});
window.addEventListener('focus', () => {
  if (supabaseClient && currentUser) syncOnStartupOrResume();
});

function saveSbConfig(url, key, email, mKey) {
  localStorage.setItem(SB_CONFIG_KEY, JSON.stringify({ url, key, email, masterKey: mKey }));
}

async function cloudLogin() {
  const url = document.getElementById('sbUrlInput').value.trim();
  const key = document.getElementById('sbKeyInput').value.trim();
  const email = document.getElementById('sbEmailInput').value.trim();
  const password = document.getElementById('sbPassInput').value;
  const mKey = document.getElementById('e2ePassInput').value;

  if (!url || !key || !email || !password || !mKey || mKey.length < 4) {
    return showCloudError('Bitte alle Felder inkl. Daten-Passwort (mind. 4 Zeichen) ausfüllen.');
  }
  showCloudError('');
  try {
    masterKey = mKey;
    saveSbConfig(url, key, email, masterKey);
    document.getElementById('e2ePassConnectedInput').value = masterKey;
    supabaseClient = window.supabase.createClient(url, key);
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = data.user;
    updateCloudModalUI();
    await syncOnStartupOrResume();
  } catch (err) {
    showCloudError('Anmeldung fehlgeschlagen: ' + (err.message || err));
  }
}

async function cloudSignUp() {
  const url = document.getElementById('sbUrlInput').value.trim();
  const key = document.getElementById('sbKeyInput').value.trim();
  const email = document.getElementById('sbEmailInput').value.trim();
  const password = document.getElementById('sbPassInput').value;
  const mKey = document.getElementById('e2ePassInput').value;

  if (!url || !key || !email || password.length < 6 || !mKey || mKey.length < 4) {
    return showCloudError('Bitte alle Felder ausfüllen.');
  }
  showCloudError('');
  try {
    masterKey = mKey;
    saveSbConfig(url, key, email, masterKey);
    supabaseClient = window.supabase.createClient(url, key);
    const { data, error } = await supabaseClient.auth.signUp({ email, password });
    if (error) throw error;
    if (data.session && data.user) {
      currentUser = data.user;
      updateCloudModalUI();
      await pushStateToCloud(false);
    } else {
      showCloudError('Konto erstellt! Falls nötig in Supabase unter Users bestätigen.');
    }
  } catch (err) {
    showCloudError('Registrierung fehlgeschlagen: ' + (err.message || err));
  }
}

async function cloudLogout() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  currentUser = null;
  updateCloudModalUI();
  setSyncPill('warn', 'Abgemeldet');
}

function updateCloudModalUI() {
  const box = document.getElementById('cloudStatusBox');
  const info = document.getElementById('cloudUserInfo');
  const badge = document.getElementById('e2eStatusBadge');
  const loginForm = document.getElementById('cloudLoginForm');
  const connActions = document.getElementById('cloudConnectedActions');

  if (currentUser) {
    box.className = 'sync-box cloud-active';
    info.innerHTML = `✅ Verbunden als <strong>${escapeHtml(currentUser.email)}</strong>`;
    badge.style.display = masterKey ? 'inline-flex' : 'none';
    loginForm.style.display = 'none';
    connActions.style.display = 'flex';
  } else {
    box.className = 'sync-box';
    info.textContent = 'Nicht mit Supabase verbunden';
    badge.style.display = 'none';
    loginForm.style.display = 'block';
    connActions.style.display = 'none';
  }
}

function toggleSqlBox() {
  const w = document.getElementById('sqlBoxWrapper');
  w.style.display = w.style.display === 'none' ? 'block' : 'none';
}
function copySqlCode() {
  navigator.clipboard.writeText(document.getElementById('sqlCodeText').textContent).then(() => showToast('SQL kopiert!'));
}

function createSnapshotIfDue() {
  const now = Date.now();
  if (now - lastSnapshotTime < 15000) return;
  lastSnapshotTime = now;
  let snaps = [];
  try { snaps = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]'); } catch (e) {}
  snaps.unshift({ ts: now, label: new Date(now).toLocaleString('de-DE'), data: JSON.stringify(state) });
  snaps = snaps.slice(0, 10);
  // Passt es nicht, ältere Punkte weglassen – die Hauptdaten sind bereits gespeichert.
  while (snaps.length) {
    try {
      localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snaps));
      return;
    } catch (e) {
      if (!isQuotaError(e)) return;
      snaps.pop();
    }
  }
  try { localStorage.removeItem(SNAPSHOTS_KEY); } catch (e) {}
}

/* =========================================================
   SPEICHERPLATZ: WARNUNG & AUFRÄUMEN
   ========================================================= */
const LOCAL_QUOTA_HINT_BYTES = 5 * 1024 * 1024; // übliche Grenze je Website
let localSaveFailed = false;
let localSaveErrorText = '';

function isQuotaError(e) {
  if (!e) return false;
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014;
}

function dropOldestSnapshot() {
  try {
    const snaps = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]');
    if (!Array.isArray(snaps) || snaps.length === 0) return false;
    snaps.pop();
    if (snaps.length) localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snaps));
    else localStorage.removeItem(SNAPSHOTS_KEY);
    return true;
  } catch (e) {
    // Notfalls alle Punkte auf einmal entfernen
    try {
      if (localStorage.getItem(SNAPSHOTS_KEY) === null) return false;
      localStorage.removeItem(SNAPSHOTS_KEY);
      return true;
    } catch (e2) { return false; }
  }
}

function reportLocalSaveFailure(err) {
  const wasFailed = localSaveFailed;
  localSaveFailed = true;
  localSaveErrorText = isQuotaError(err)
    ? 'Der Speicher dieses Browsers ist voll.'
    : 'Der Browser verweigert das Speichern' + (err && err.message ? ` (${err.message})` : '') + '.';
  console.error('Lokales Speichern fehlgeschlagen:', err);
  updateStorageWarningBanner();
  if (document.getElementById('storageModal')?.classList.contains('open')) renderStorageModal();
  if (!wasFailed) showToast('⚠️ Nicht gespeichert! ' + localSaveErrorText);
}

function reportLocalSaveSuccess() {
  if (!localSaveFailed) return;
  localSaveFailed = false;
  localSaveErrorText = '';
  updateStorageWarningBanner();
  showToast('✅ Alles wieder lokal gespeichert.');
}

function updateStorageWarningBanner() {
  const banner = document.getElementById('storageWarningBanner');
  if (!banner) return;
  banner.style.display = localSaveFailed ? 'flex' : 'none';
  document.body.classList.toggle('has-storage-warning', localSaveFailed);
  const txt = document.getElementById('storageWarningText');
  if (txt) {
    const cloudHint = (supabaseClient && currentUser && masterKey)
      ? ' Die Cloud-Sicherung läuft weiter, auf diesem Gerät gehen Änderungen aber beim Neuladen verloren.'
      : ' Änderungen seit dem Fehler gehen beim Neuladen oder Schließen verloren.';
    txt.textContent = 'Nicht gespeichert! ' + localSaveErrorText + cloudHint;
  }
}

window.addEventListener('beforeunload', (e) => {
  if (!localSaveFailed) return;
  e.preventDefault();
  e.returnValue = '';
});

/* Zeichen × 2 ≈ Bytes (localStorage speichert UTF-16) */
function storageSizeOf(str) { return (str ? str.length : 0) * 2; }

function formatStorageSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function measureLocalStorage() {
  let total = 0, snapshots = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const v = localStorage.getItem(k) || '';
      const size = storageSizeOf(k) + storageSizeOf(v);
      total += size;
      if (k === SNAPSHOTS_KEY) snapshots = size;
    }
  } catch (e) {}
  return { total, snapshots };
}

function listStoredWorksheets() {
  const out = [];
  (state.lessons || []).forEach(les => {
    (les.generatedMaterials || []).forEach(mat => {
      out.push({ les, mat, size: storageSizeOf(mat.html || '') + storageSizeOf(mat.summary || '') });
    });
  });
  return out.sort((a, b) => b.size - a.size);
}

/* Gezeichnete Grafiken (SVG) aus gespeicherten Blättern entfernen. Die Grafikdaten
   bleiben in data-figure, beim Öffnen zeichnet rerenderAllFigures sie neu. */
function compactWorksheetHtml(html) {
  if (!html) return html;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('figure.ws-figure[data-figure]').forEach(fig => {
    fig.innerHTML = '';
  });
  return tpl.innerHTML;
}

function openStorageModal() {
  renderStorageModal();
  openModal('storageModal');
}

function renderStorageModal() {
  const { total, snapshots } = measureLocalStorage();
  const pct = localSaveFailed ? 100 : Math.min(100, Math.round(total / LOCAL_QUOTA_HINT_BYTES * 100));
  document.getElementById('storageUsageText').textContent =
    `Belegt: ca. ${formatStorageSize(total)}. Browser erlauben je Website meist nur 5–10 MB.`;
  const bar = document.getElementById('storageUsageBar');
  bar.style.width = pct + '%';
  bar.className = 'storage-bar-fill' + (localSaveFailed || pct >= 90 ? ' full' : pct >= 70 ? ' high' : '');

  const err = document.getElementById('storageErrorBox');
  err.style.display = localSaveFailed ? 'block' : 'none';
  err.textContent = localSaveFailed
    ? '⚠️ Deine letzten Änderungen sind NICHT gespeichert. ' + localSaveErrorText +
      ' Lade zuerst ein Backup herunter und schaffe dann unten Platz.'
    : '';

  const snapBtn = document.getElementById('storageClearSnapshotsBtn');
  snapBtn.textContent = `🗑️ Wiederherstellungspunkte löschen (${snapshots ? formatStorageSize(snapshots) : 'keine'})`;
  snapBtn.disabled = !snapshots;

  const sheets = listStoredWorksheets();
  const sheetsTotal = sheets.reduce((s, x) => s + x.size, 0);
  document.getElementById('storageCompactBtn').disabled = sheets.length === 0;
  document.getElementById('storageSheetsSummary').textContent = sheets.length
    ? `${sheets.length} gespeicherte KI-Blätter, zusammen ca. ${formatStorageSize(sheetsTotal)}:`
    : 'Keine gespeicherten KI-Blätter.';

  const list = document.getElementById('storageSheetsList');
  list.innerHTML = sheets.map(({ les, mat, size }) => {
    const course = (state.courses || []).find(c => c.id === les.courseId);
    const where = [course ? course.name : '', les.date ? formatGermanDate(les.date) : '', les.topic || ''].filter(Boolean).join(' · ');
    return `
      <div class="snapshot-item storage-sheet-item">
        <span><strong>${escapeHtml(mat.title || 'KI-Arbeitsblatt')}</strong><br><small class="hint">${escapeHtml(where)} – ${formatStorageSize(size)}</small></span>
        <span style="display:flex; gap:5px; flex-shrink:0;">
          <button class="btn btn-xs" onclick="exportStoredWorksheet('${les.id}','${mat.id}')" title="Als Word-Datei herunterladen">⬇️ .doc</button>
          <button class="btn btn-xs btn-danger" onclick="deleteStoredWorksheet('${les.id}','${mat.id}')" title="Aus der App löschen">🗑️</button>
        </span>
      </div>`;
  }).join('');
}

function findStoredWorksheet(lessonId, matId) {
  const les = (state.lessons || []).find(l => l.id === lessonId);
  const mat = les && (les.generatedMaterials || []).find(m => m.id === matId);
  return { les, mat };
}

function exportStoredWorksheet(lessonId, matId) {
  const { mat } = findStoredWorksheet(lessonId, matId);
  if (!mat) return;
  // Grafiken außerhalb des sichtbaren Bereichs neu zeichnen, dann exportieren
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute; left:-10000px; top:0; width:210mm;';
  holder.innerHTML = mat.html || '';
  document.body.appendChild(holder);
  try {
    if (typeof rerenderAllFigures === 'function') rerenderAllFigures(holder);
    downloadWorksheetDoc(mat.title || 'Arbeitsblatt', holder.innerHTML, true, true);
  } finally {
    holder.remove();
  }
}

function deleteStoredWorksheet(lessonId, matId) {
  const { les, mat } = findStoredWorksheet(lessonId, matId);
  if (!mat) return;
  if (!confirm(`„${mat.title || 'KI-Arbeitsblatt'}“ endgültig aus der App löschen?\nTipp: Vorher mit „⬇️ .doc“ sichern.`)) return;
  les.generatedMaterials = les.generatedMaterials.filter(m => m.id !== matId);
  if (editingLessonDraft && editingLessonDraft.id === lessonId && editingLessonDraft.generatedMaterials) {
    editingLessonDraft.generatedMaterials = editingLessonDraft.generatedMaterials.filter(m => m.id !== matId);
    if (typeof renderLessonAttachments === 'function') renderLessonAttachments();
  }
  commitChange();
  renderPlanner();
  renderStorageModal();
}

function compactStoredWorksheets() {
  const before = listStoredWorksheets().reduce((s, x) => s + x.size, 0);
  (state.lessons || []).forEach(les => {
    (les.generatedMaterials || []).forEach(mat => { mat.html = compactWorksheetHtml(mat.html); });
  });
  if (editingLessonDraft && editingLessonDraft.generatedMaterials) {
    editingLessonDraft.generatedMaterials.forEach(mat => { mat.html = compactWorksheetHtml(mat.html); });
  }
  const after = listStoredWorksheets().reduce((s, x) => s + x.size, 0);
  commitChange();
  renderStorageModal();
  showToast(before > after ? `KI-Blätter verkleinert: ${formatStorageSize(before - after)} frei.` : 'Die KI-Blätter sind bereits verkleinert.');
}

function clearAllSnapshots() {
  if (!confirm('Alle lokalen Wiederherstellungspunkte löschen? Deine aktuellen Daten bleiben erhalten.')) return;
  try { localStorage.removeItem(SNAPSHOTS_KEY); } catch (e) {}
  lastSnapshotTime = Date.now(); // nicht sofort wieder einen neuen anlegen
  if (localSaveFailed) saveLocalOnly();
  renderSnapshotsList();
  renderStorageModal();
}

function retryLocalSave() {
  if (saveLocalOnly()) showToast('Gespeichert.');
  else showToast('Immer noch kein Platz. Bitte unten aufräumen.');
  renderStorageModal();
}

/* =========================================================
   TAB NAVIGATION & BLICKSCHUTZ
   ========================================================= */
function switchMainTab(tab) {
  document.getElementById('gradesView').style.display = tab === 'grades' ? 'block' : 'none';
  document.getElementById('plannerView').style.display = tab === 'planner' ? 'block' : 'none';
  document.getElementById('tabBtnGrades').classList.toggle('active', tab === 'grades');
  document.getElementById('tabBtnPlanner').classList.toggle('active', tab === 'planner');
  if (tab === 'planner') renderPlanner();
  else renderGrades();
}

function formatDisplayName(fullName) {
  if (!state.privacyMode) return fullName;
  const parts = fullName.split(',').map(s => s.trim());
  if (parts.length === 2) return `${parts[0].charAt(0)}., ${parts[1].charAt(0)}.`;
  return fullName.split(/\s+/).map(p => p.charAt(0) + '.').join(' ');
}

function togglePrivacyMode() {
  state.privacyMode = !state.privacyMode;
  commitChange(true);
  renderAll();
}

function getActiveCourse() {
  return state.courses.find(c => c.id === state.activeCourseId) || state.courses[0];
}

function getCourseColor(courseId) {
  const idx = Math.max(0, state.courses.findIndex(c => c.id === courseId));
  return CAT_COLORS[idx % CAT_COLORS.length];
}

function renderAll() {
  renderGrades();
  renderPlanner();
}

/* =========================================================
   NOTENRECHNER LOGIK
   ========================================================= */
function parseGradeValue(raw, scale, assessment) {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim().replace(',', '.');
  if (str === '') return null;

  if (assessment && assessment.mode === 'points' && assessment.maxPoints > 0) {
    const pts = parseFloat(str);
    if (isNaN(pts) || pts < 0) return null;
    const ratio = Math.min(1, pts / assessment.maxPoints);
    return scale === '1-6'
      ? Math.max(1, Math.min(6, 6 - 5 * ratio))
      : Math.max(0, Math.min(15, ratio * 15));
  }

  if (scale === '1-6') {
    const match = str.match(/^([1-6])([+-])?$/);
    if (match) {
      let val = parseFloat(match[1]);
      if (match[2] === '+') val -= 0.33;
      if (match[2] === '-') val += 0.33;
      return Math.max(1, Math.min(6, val));
    }
    const num = parseFloat(str);
    if (!isNaN(num) && num >= 1 && num <= 6) return num;
    return null;
  } else {
    const num = parseFloat(str);
    if (!isNaN(num) && num >= 0 && num <= 15) return num;
    return null;
  }
}

function formatGrade(val, scale) {
  if (val === null || val === undefined || isNaN(val)) return '–';
  return val.toFixed(2).replace('.', ',');
}

function gradeColorClass(val, scale) {
  if (val === null || isNaN(val)) return '';
  if (scale === '1-6') return val <= 2.4 ? 'grade-good' : (val <= 4.0 ? 'grade-mid' : 'grade-bad');
  return val >= 10 ? 'grade-good' : (val >= 5 ? 'grade-mid' : 'grade-bad');
}

function computeStudentResults(course, student) {
  const catAverages = {};
  let weightedSum = 0;
  let activeWeightSum = 0;

  course.categories.forEach(cat => {
    const catAss = course.assessments.filter(a => a.categoryId === cat.id);
    let sum = 0, wSum = 0;
    catAss.forEach(ass => {
      const val = parseGradeValue(student.grades[ass.id], course.scale, ass);
      if (val !== null) {
        const w = Number(ass.weight) || 1;
        sum += val * w;
        wSum += w;
      }
    });
    if (wSum > 0) {
      const avg = sum / wSum;
      catAverages[cat.id] = avg;
      const catW = Number(cat.weight) || 0;
      if (catW > 0) {
        weightedSum += avg * catW;
        activeWeightSum += catW;
      }
    } else {
      catAverages[cat.id] = null;
    }
  });

  const total = activeWeightSum > 0 ? weightedSum / activeWeightSum : null;
  return { catAverages, total };
}

function getUniqueSubClasses(course) {
  const set = new Set();
  course.students.forEach(s => { if (s.subClass && s.subClass.trim()) set.add(s.subClass.trim()); });
  return Array.from(set).sort();
}

function getSubClassBadgeStyle(subClass, uniqueList) {
  const idx = Math.max(0, uniqueList.indexOf(subClass)) % SUBCLASS_STYLES.length;
  return SUBCLASS_STYLES[idx];
}

function setSubClassFilter(val) { state.subClassFilter = val; renderGrades(); }
function changeSortMode(val) { state.sortMode = val; saveLocalOnly(); renderGrades(); }

function renderGrades() {
  const course = getActiveCourse();
  if (!course) return;

  const privBtn = document.getElementById('privacyToggleBtn');
  privBtn.textContent = state.privacyMode ? '🙈 Blickschutz: An' : '👁️ Blickschutz: Aus';
  privBtn.className = state.privacyMode ? 'btn btn-sm btn-active-privacy' : 'btn btn-sm';

  const select = document.getElementById('courseSelect');
  select.innerHTML = state.courses.map(c =>
    `<option value="${c.id}" ${c.id === course.id ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.term || '')})</option>`
  ).join('');

  const subClasses = getUniqueSubClasses(course);
  const subBar = document.getElementById('subClassBar');
  if (subClasses.length > 0) {
    subBar.style.display = 'flex';
    if (state.subClassFilter !== 'ALL' && !subClasses.includes(state.subClassFilter)) state.subClassFilter = 'ALL';
    document.getElementById('subClassPills').innerHTML = [
      `<button class="filter-pill ${state.subClassFilter === 'ALL' ? 'active' : ''}" onclick="setSubClassFilter('ALL')">Alle (${course.students.length})</button>`,
      ...subClasses.map(sc => {
        const count = course.students.filter(s => (s.subClass || '').trim() === sc).length;
        return `<button class="filter-pill ${state.subClassFilter === sc ? 'active' : ''}" onclick="setSubClassFilter('${escapeHtml(sc)}')">Klasse ${escapeHtml(sc)} (${count})</button>`;
      })
    ].join('');
    document.getElementById('sortSelect').value = state.sortMode;
  } else {
    subBar.style.display = 'none';
    state.subClassFilter = 'ALL';
  }

  const totalWeight = course.categories.reduce((acc, c) => acc + (Number(c.weight) || 0), 0);
  const wBadge = document.getElementById('weightBadge');
  wBadge.textContent = `Summe: ${totalWeight} %`;
  wBadge.className = 'weight-badge ' + (Math.abs(totalWeight - 100) < 0.01 ? 'weight-ok' : 'weight-warn');

  document.getElementById('categoryList').innerHTML = course.categories.map(cat => {
    const catAss = course.assessments.filter(a => a.categoryId === cat.id);
    const subSummary = catAss.length
      ? catAss.map(a => `${escapeHtml(a.title)} (${String(a.weight).replace('.', ',')}x)`).join(', ')
      : 'noch keine Noten';
    return `
      <div class="cat-chip">
        <span class="cat-dot" style="background:${cat.color};"></span>
        <span><strong>${escapeHtml(cat.name)}</strong> <span style="color:var(--muted); font-size:12px;">[${subSummary}]</span></span>
        <strong>${cat.weight} %</strong>
      </div>
    `;
  }).join('');

  let visibleStudents = [...course.students];
  if (state.subClassFilter !== 'ALL') {
    visibleStudents = visibleStudents.filter(s => (s.subClass || '').trim() === state.subClassFilter);
  }
  visibleStudents.sort((a, b) => {
    if (state.sortMode === 'subClass') {
      const scA = (a.subClass || 'zzz').toLowerCase();
      const scB = (b.subClass || 'zzz').toLowerCase();
      if (scA !== scB) return scA.localeCompare(scB, 'de');
    }
    return a.name.localeCompare(b.name, 'de');
  });

  const allTotals = course.students.map(s => computeStudentResults(course, s).total).filter(v => v !== null);
  const courseAvg = allTotals.length ? (allTotals.reduce((a, b) => a + b, 0) / allTotals.length) : null;

  let statsHtml = `
    <div class="stat-pill">Schüler: <strong>${course.students.length}</strong></div>
    <div class="stat-pill">System: <strong>${course.scale === '1-6' ? 'Noten 1–6' : 'Punkte 0–15'}</strong></div>
    <div class="stat-pill">Kursschnitt: <strong>${formatGrade(courseAvg, course.scale)}</strong></div>
  `;
  if (state.subClassFilter !== 'ALL') {
    const subTotals = visibleStudents.map(s => computeStudentResults(course, s).total).filter(v => v !== null);
    const subAvg = subTotals.length ? (subTotals.reduce((a, b) => a + b, 0) / subTotals.length) : null;
    statsHtml += `<div class="stat-pill" style="background:var(--primary-s); border-color:#bfdbfe;">Schnitt ${escapeHtml(state.subClassFilter)}: <strong>${formatGrade(subAvg, course.scale)}</strong></div>`;
  }
  document.getElementById('courseStats').innerHTML = statsHtml;

  const orderedAssessments = [];
  course.categories.forEach(cat => {
    const inCat = course.assessments.filter(a => a.categoryId === cat.id);
    const catWeightTotal = inCat.reduce((sum, a) => sum + (Number(a.weight) || 1), 0);
    inCat.forEach(a => {
      const pct = catWeightTotal > 0 ? Math.round(((Number(a.weight) || 1) / catWeightTotal) * 100) : 100;
      orderedAssessments.push({ ...a, category: cat, intraPct: pct });
    });
  });

  document.getElementById('gradeTableHead').innerHTML = `
    <tr>
      <th class="sticky-col">Name ${subClasses.length ? '(Stammklasse)' : ''}</th>
      ${orderedAssessments.map(ass => `
        <th>
          <span class="th-cat-badge" style="background:${ass.category.color};">${escapeHtml(ass.category.name)}</span>
          <div style="font-weight:700;">${escapeHtml(ass.title)}</div>
          <div style="font-size:11px; color:var(--muted);">${ass.mode === 'points' ? `max. ${ass.maxPoints} Pkt.` : 'Direkt'}</div>
          <span class="th-weight-pill">Gew. ${String(ass.weight).replace('.', ',')}x (~${ass.intraPct} %)</span>
          <div>
            <button class="icon-btn" title="Bearbeiten" onclick="openAssessmentModal('${ass.id}')">✏️</button>
          </div>
        </th>
      `).join('')}
      ${course.categories.map(cat => `
        <th class="cat-avg-col">
          <div>Ø ${escapeHtml(cat.name)}</div>
          <small style="color:var(--muted);">${cat.weight} %</small>
        </th>
      `).join('')}
      <th class="total-avg-col">Gesamt</th>
    </tr>
  `;

  const tbody = document.getElementById('gradeTableBody');
  if (visibleStudents.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${orderedAssessments.length + course.categories.length + 2}" style="padding:24px; color:var(--muted);">Keine Einträge vorhanden.</td></tr>`;
  } else {
    tbody.innerHTML = visibleStudents.map(stu => {
      const res = computeStudentResults(course, stu);
      const sc = (stu.subClass || '').trim();
      const scStyle = sc ? getSubClassBadgeStyle(sc, subClasses) : null;

      return `
        <tr>
          <td class="sticky-col">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; cursor:pointer;" onclick="openEditStudentModal('${stu.id}')">
              <strong>${escapeHtml(formatDisplayName(stu.name))}</strong>
              ${sc ? `<span style="font-size:10.5px; font-weight:700; padding:1px 6px; border-radius:999px; background:${scStyle.bg}; color:${scStyle.fg};">${escapeHtml(sc)}</span>` : ''}
            </div>
          </td>
          ${orderedAssessments.map(ass => {
            const rawVal = stu.grades[ass.id] ?? '';
            const parsed = parseGradeValue(rawVal, course.scale, ass);
            const computedHint = (ass.mode === 'points' && parsed !== null)
              ? `<span class="computed-grade">Note: ${formatGrade(parsed, course.scale)}</span>` : '';
            return `
              <td>
                <input type="text" class="grade-input" value="${escapeHtml(rawVal)}" placeholder="${ass.mode === 'points' ? 'Pkt' : '–'}"
                  oninput="handleGradeInput('${stu.id}', '${ass.id}', this.value)" onchange="renderGrades()" />
                <span id="hint_${stu.id}_${ass.id}">${computedHint}</span>
              </td>
            `;
          }).join('')}
          ${course.categories.map(cat => {
            const avg = res.catAverages[cat.id];
            return `<td id="cat_${stu.id}_${cat.id}" class="cat-avg-col ${gradeColorClass(avg, course.scale)}">${formatGrade(avg, course.scale)}</td>`;
          }).join('')}
          <td id="tot_${stu.id}" class="total-avg-col ${gradeColorClass(res.total, course.scale)}">${formatGrade(res.total, course.scale)}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('gradeTableFoot').innerHTML = `
    <tr>
      <td class="sticky-col">Durchschnitt (${state.subClassFilter === 'ALL' ? 'Gesamt' : 'Klasse ' + escapeHtml(state.subClassFilter)})</td>
      ${orderedAssessments.map(ass => {
        const vals = visibleStudents.map(s => parseGradeValue(s.grades[ass.id], course.scale, ass)).filter(v => v !== null);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        return `<td>${formatGrade(avg, course.scale)}</td>`;
      }).join('')}
      ${course.categories.map(cat => {
        const vals = visibleStudents.map(s => computeStudentResults(course, s).catAverages[cat.id]).filter(v => v !== null);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        return `<td>${formatGrade(avg, course.scale)}</td>`;
      }).join('')}
      <td class="total-avg-col">${(() => {
        const vals = visibleStudents.map(s => computeStudentResults(course, s).total).filter(v => v !== null);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        return formatGrade(avg, course.scale);
      })()}</td>
    </tr>
  `;
}

function handleGradeInput(studentId, assId, value) {
  const course = getActiveCourse();
  const stu = course.students.find(s => s.id === studentId);
  if (!stu) return;
  const trimmed = value.trim();
  if (trimmed === '') delete stu.grades[assId];
  else stu.grades[assId] = trimmed;

  const ass = course.assessments.find(a => a.id === assId);
  const hintEl = document.getElementById(`hint_${studentId}_${assId}`);
  if (hintEl && ass) {
    const parsed = parseGradeValue(trimmed, course.scale, ass);
    hintEl.innerHTML = (ass.mode === 'points' && parsed !== null)
      ? `<span class="computed-grade">Note: ${formatGrade(parsed, course.scale)}</span>` : '';
  }
  const res = computeStudentResults(course, stu);
  course.categories.forEach(cat => {
    const cEl = document.getElementById(`cat_${studentId}_${cat.id}`);
    if (cEl) {
      const avg = res.catAverages[cat.id];
      cEl.className = `cat-avg-col ${gradeColorClass(avg, course.scale)}`;
      cEl.textContent = formatGrade(avg, course.scale);
    }
  });
  const tEl = document.getElementById(`tot_${studentId}`);
  if (tEl) {
    tEl.className = `total-avg-col ${gradeColorClass(res.total, course.scale)}`;
    tEl.textContent = formatGrade(res.total, course.scale);
  }
  commitChange(false);
}

function switchCourse(courseId) {
  state.activeCourseId = courseId;
  state.subClassFilter = 'ALL';
  saveLocalOnly();
  renderGrades();
}

function openCourseModal(isEdit) {
  editingCourse = isEdit;
  const course = getActiveCourse();
  document.getElementById('courseModalTitle').textContent = isEdit ? 'Kurs bearbeiten' : 'Neuen Kurs anlegen';
  document.getElementById('courseNameInput').value = isEdit ? course.name : '';
  document.getElementById('courseTermInput').value = isEdit ? (course.term || '') : '2026/27 – 1. Hj.';
  document.getElementById('courseScaleInput').value = isEdit ? course.scale : '1-6';
  document.getElementById('deleteCourseBtn').style.display = (isEdit && state.courses.length > 1) ? 'inline-flex' : 'none';
  openModal('courseModal');
}

function saveCourse() {
  const name = document.getElementById('courseNameInput').value.trim();
  if (!name) return showToast('Bitte einen Kursnamen eingeben.');
  const term = document.getElementById('courseTermInput').value.trim();
  const scale = document.getElementById('courseScaleInput').value;

  if (editingCourse) {
    const course = getActiveCourse();
    course.name = name; course.term = term; course.scale = scale;
  } else {
    const newCourse = {
      id: uid('course'), name, term, scale,
      categories: [
        { id: uid('cat'), name: 'Schriftlich (Klassenarbeiten)', weight: 50, color: '#2563eb' },
        { id: uid('cat'), name: 'Mündlich / Epochal', weight: 50, color: '#16a34a' }
      ],
      assessments: [], students: []
    };
    state.courses.push(newCourse);
    state.activeCourseId = newCourse.id;
  }
  closeModal('courseModal');
  commitChange(true);
  renderAll();
}

function deleteCurrentCourse() {
  if (state.courses.length <= 1 || !confirm('Diesen Kurs wirklich löschen?')) return;
  state.courses = state.courses.filter(c => c.id !== state.activeCourseId);
  state.activeCourseId = state.courses[0].id;
  closeModal('courseModal');
  commitChange(true);
  renderAll();
}

function openCategoriesModal() {
  const course = getActiveCourse();
  document.getElementById('categoriesEditorList').innerHTML =
    course.categories.map((cat, idx) => renderCategoryEditorRow(cat, idx)).join('');
  openModal('categoriesModal');
}

function renderCategoryEditorRow(cat, idx) {
  return `
    <div class="cat-edit-row" data-cat-id="${cat.id || ''}">
      <input type="color" value="${cat.color || CAT_COLORS[idx % CAT_COLORS.length]}" style="width:28px; height:32px; border:none; background:none; cursor:pointer;" />
      <input type="text" class="form-control" value="${escapeHtml(cat.name)}" placeholder="Kategoriename" />
      <input type="number" class="form-control" value="${cat.weight}" min="0" max="100" step="5" />
      <button class="btn btn-danger btn-sm" onclick="this.parentElement.remove()">✕</button>
    </div>
  `;
}

function addCategoryRow() {
  const list = document.getElementById('categoriesEditorList');
  const idx = list.children.length;
  list.insertAdjacentHTML('beforeend', renderCategoryEditorRow({ id: uid('cat'), name: '', weight: 20, color: CAT_COLORS[idx % CAT_COLORS.length] }, idx));
}

function saveCategories() {
  const course = getActiveCourse();
  const rows = Array.from(document.querySelectorAll('#categoriesEditorList .cat-edit-row'));
  const nextCats = [];
  rows.forEach(row => {
    const inputs = row.querySelectorAll('input');
    const name = inputs[1].value.trim();
    if (name) {
      nextCats.push({ id: row.dataset.catId || uid('cat'), name, weight: parseFloat(inputs[2].value) || 0, color: inputs[0].value });
    }
  });
  if (nextCats.length === 0) return showToast('Mindestens eine Kategorie erforderlich.');
  course.categories = nextCats;
  closeModal('categoriesModal');
  commitChange(true);
  renderGrades();
}

function openAssessmentModal(assId) {
  const course = getActiveCourse();
  editingAssessmentId = assId;
  const catSelect = document.getElementById('assCatInput');
  catSelect.innerHTML = course.categories.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');

  if (assId) {
    const ass = course.assessments.find(a => a.id === assId);
    document.getElementById('assessmentModalTitle').textContent = 'Leistungsnachweis / Gewichtung bearbeiten';
    document.getElementById('assTitleInput').value = ass.title;
    catSelect.value = ass.categoryId;
    document.getElementById('assWeightInput').value = ass.weight;
    document.getElementById('assDateInput').value = ass.date || '';
    document.getElementById('assModeInput').value = ass.mode || 'direct';
    document.getElementById('assMaxPointsInput').value = ass.maxPoints || 20;
    document.getElementById('deleteAssBtn').style.display = 'inline-flex';
  } else {
    document.getElementById('assessmentModalTitle').textContent = 'Neuer Leistungsnachweis / Vokabeltest';
    document.getElementById('assTitleInput').value = '';
    if (course.categories.length > 1) catSelect.value = course.categories[1].id;
    document.getElementById('assWeightInput').value = '0.25';
    document.getElementById('assDateInput').value = toISODate(new Date());
    document.getElementById('assModeInput').value = 'direct';
    document.getElementById('assMaxPointsInput').value = '20';
    document.getElementById('deleteAssBtn').style.display = 'none';
  }
  toggleMaxPointsField();
  updateIntraWeightPreview();
  openModal('assessmentModal');
}

function setAssWeight(val) {
  document.getElementById('assWeightInput').value = val;
  updateIntraWeightPreview();
}

function updateIntraWeightPreview() {
  const course = getActiveCourse();
  const catId = document.getElementById('assCatInput').value;
  const cat = course.categories.find(c => c.id === catId);
  const w = parseFloat(document.getElementById('assWeightInput').value) || 0;
  const previewEl = document.getElementById('intraWeightPreview');
  if (!cat || !previewEl) return;

  const others = course.assessments.filter(a => a.categoryId === catId && a.id !== editingAssessmentId);
  const sumOthers = others.reduce((acc, a) => acc + (Number(a.weight) || 1), 0);
  const totalInCat = sumOthers + w;
  const sharePct = totalInCat > 0 ? Math.round((w / totalInCat) * 100) : 100;
  const overallPct = Math.round((sharePct / 100) * (Number(cat.weight) || 0) * 10) / 10;

  previewEl.innerHTML = `<strong>Vorschau in „${escapeHtml(cat.name)}“:</strong> Bei Gewichtung <strong>${String(w).replace('.', ',')}x</strong> macht diese Note aktuell ca. <strong>${sharePct} %</strong> dieser Kategorie aus (~<strong>${String(overallPct).replace('.', ',')} %</strong> der Gesamtnote).`;
}

function toggleMaxPointsField() {
  document.getElementById('maxPointsGroup').style.display =
    document.getElementById('assModeInput').value === 'points' ? 'block' : 'none';
}

function saveAssessment() {
  const course = getActiveCourse();
  const title = document.getElementById('assTitleInput').value.trim();
  if (!title) return showToast('Bitte eine Bezeichnung eingeben.');
  const payload = {
    id: editingAssessmentId || uid('ass'),
    title,
    categoryId: document.getElementById('assCatInput').value,
    weight: parseFloat(document.getElementById('assWeightInput').value) || 1,
    date: document.getElementById('assDateInput').value,
    mode: document.getElementById('assModeInput').value,
    maxPoints: parseFloat(document.getElementById('assMaxPointsInput').value) || 20
  };
  if (editingAssessmentId) {
    const idx = course.assessments.findIndex(a => a.id === editingAssessmentId);
    if (idx > -1) course.assessments[idx] = payload;
  } else {
    course.assessments.push(payload);
  }
  closeModal('assessmentModal');
  commitChange(true);
  renderGrades();
}

function deleteEditingAssessment() {
  if (!editingAssessmentId || !confirm('Diese Spalte inkl. aller Noten löschen?')) return;
  const course = getActiveCourse();
  course.assessments = course.assessments.filter(a => a.id !== editingAssessmentId);
  course.students.forEach(s => delete s.grades[editingAssessmentId]);
  closeModal('assessmentModal');
  commitChange(true);
  renderGrades();
}

function openAddStudentsModal() {
  document.getElementById('defaultSubClassInput').value = '';
  document.getElementById('studentsTextarea').value = '';
  openModal('addStudentsModal');
}

function saveAddedStudents() {
  const course = getActiveCourse();
  const defaultSc = document.getElementById('defaultSubClassInput').value.trim();
  const lines = document.getElementById('studentsTextarea').value.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return showToast('Bitte mindestens einen Eintrag eingeben.');

  lines.forEach(line => {
    let name = line;
    let subClass = defaultSc;
    const parenMatch = line.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    const semiMatch = line.match(/^(.+?)\s*;\s*([^;]+)\s*$/);
    if (parenMatch) { name = parenMatch[1].trim(); subClass = parenMatch[2].trim(); }
    else if (semiMatch) { name = semiMatch[1].trim(); subClass = semiMatch[2].trim(); }
    course.students.push({ id: uid('stu'), name, subClass, grades: {} });
  });

  closeModal('addStudentsModal');
  commitChange(true);
  renderGrades();
  showToast(`${lines.length} Einträge hinzugefügt.`);
}

function openEditStudentModal(stuId) {
  const course = getActiveCourse();
  const stu = course.students.find(s => s.id === stuId);
  if (!stu) return;
  editingStudentId = stuId;
  document.getElementById('editStudentNameInput').value = stu.name;
  document.getElementById('editStudentSubClassInput').value = stu.subClass || '';
  openModal('editStudentModal');
}

function saveEditedStudent() {
  const course = getActiveCourse();
  const stu = course.students.find(s => s.id === editingStudentId);
  if (!stu) return;
  const name = document.getElementById('editStudentNameInput').value.trim();
  if (!name) return showToast('Name darf nicht leer sein.');
  stu.name = name;
  stu.subClass = document.getElementById('editStudentSubClassInput').value.trim();
  closeModal('editStudentModal');
  commitChange(true);
  renderGrades();
}

function deleteEditingStudent() {
  if (!confirm('Diesen Eintrag wirklich entfernen?')) return;
  const course = getActiveCourse();
  course.students = course.students.filter(s => s.id !== editingStudentId);
  closeModal('editStudentModal');
  commitChange(true);
  renderGrades();
}

/* =========================================================
   CHRONOLOGISCHER WOCHENPLANER & STUNDENPLAN-VORLAGE
   ========================================================= */
function shiftWeek(deltaWeeks) {
  currentMondayStr = addDaysISO(currentMondayStr, deltaWeeks * 7);
  renderPlanner();
}

function jumpToCurrentWeek() {
  currentMondayStr = getMondayISO(new Date());
  renderPlanner();
}

function renderPlanner() {
  const filterSelect = document.getElementById('plannerCourseFilter');
  const prevFilterVal = filterSelect.value || 'ALL';
  filterSelect.innerHTML = `<option value="ALL">Alle Kurse anzeigen</option>` +
    state.courses.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  if (state.courses.some(c => c.id === prevFilterVal)) filterSelect.value = prevFilterVal;

  const courseFilter = filterSelect.value;
  const tagFilter = (document.getElementById('plannerTagFilter').value || '').trim().toLowerCase();

  const monDate = parseISODate(currentMondayStr);
  const friStr = addDaysISO(currentMondayStr, 4);
  const kw = getISOWeekNumber(monDate);
  document.getElementById('weekTitleBadge').textContent =
    `KW ${kw} (${formatGermanDate(currentMondayStr).slice(0, 5)} – ${formatGermanDate(friStr)})`;

  const todayStr = toISODate(new Date());
  const dayNames = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
  const grid = document.getElementById('weekGrid');

  grid.innerHTML = dayNames.map((dayName, idx) => {
    const dateStr = addDaysISO(currentMondayStr, idx);
    const isToday = dateStr === todayStr;

    let dayLessons = state.lessons.filter(l => l.date === dateStr);
    if (courseFilter !== 'ALL') dayLessons = dayLessons.filter(l => l.courseId === courseFilter);
    if (tagFilter) {
      dayLessons = dayLessons.filter(l =>
        (l.tags || '').toLowerCase().includes(tagFilter) ||
        (l.topic || '').toLowerCase().includes(tagFilter)
      );
    }
    dayLessons.sort((a, b) => (a.slot || '').localeCompare(b.slot || '', 'de'));

    return `
      <div class="day-col ${isToday ? 'today' : ''}">
        <div class="day-header">
          <div>
            <strong style="font-size:13.5px;">${dayName}</strong>
            <span style="font-size:12px; color:var(--muted); margin-left:4px;">${formatGermanDate(dateStr).slice(0, 5)}</span>
          </div>
          <button class="btn btn-xs btn-primary" onclick="openLessonModal(null, '${dateStr}')">+ Stunde</button>
        </div>
        <div class="day-lessons">
          ${dayLessons.length === 0 ? `<div style="text-align:center; color:var(--muted); font-size:12px; padding:24px 8px;">Keine Stunden geplant</div>` : dayLessons.map(les => renderLessonCard(les)).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function renderLessonCard(les) {
  const course = state.courses.find(c => c.id === les.courseId);
  const cName = course ? course.name : 'Kurs';
  const cColor = getCourseColor(les.courseId);

  const statusLabels = { planned: 'Geplant', done: '✓ Gehalten', cancelled: '✕ Ausgefallen' };
  const statusClasses = { planned: 'status-planned', done: 'status-done', cancelled: 'status-cancelled' };

  const openChecks = (les.checklist || []).filter(c => !c.done).length;
  const totalChecks = (les.checklist || []).length;
  const attCount = (les.attachments || []).length;
  const aiCount = (les.generatedMaterials || []).length;
  const partCount = Object.keys(les.participation || {}).filter(k => les.participation[k]?.val || les.participation[k]?.note).length;

  const tags = (les.tags || '').split(/[\s,]+/).filter(Boolean);

  return `
    <div class="lesson-card" style="border-left-color:${cColor};">
      <div class="flex-between">
        <div>
          <span class="lesson-course-tag" style="background:${cColor};">${escapeHtml(cName)}</span>
          ${les.slot ? `<span style="font-size:11.5px; color:var(--muted); font-weight:600; margin-left:4px;">${escapeHtml(les.slot)}</span>` : ''}
        </div>
        <span class="lesson-status-badge ${statusClasses[les.status] || 'status-planned'}" onclick="cycleLessonStatus('${les.id}')" title="Klicken zum Status-Wechsel">
          ${statusLabels[les.status] || 'Geplant'}
        </span>
      </div>

      <div class="lesson-topic" onclick="openLessonModal('${les.id}')">
        ${escapeHtml(les.topic || 'Unbenannte Stunde')}
      </div>

      ${les.bookInfo ? `<div class="lesson-book-info">📖 ${escapeHtml(les.bookInfo)}</div>` : ''}
      ${les.handover ? `<div class="lesson-handover">➡️ ${escapeHtml(les.handover)}</div>` : ''}

      ${tags.length ? `<div style="display:flex; flex-wrap:wrap; gap:4px;">${tags.map(t => `<span class="tag-chip">${escapeHtml(t.startsWith('#') ? t : '#' + t)}</span>`).join('')}</div>` : ''}

      <div style="display:flex; flex-wrap:wrap; gap:4px;">
        ${attCount > 0 ? `<span class="att-chip" onclick="openLessonModal('${les.id}')">📎 ${attCount} Material(ien)</span>` : ''}
        ${aiCount > 0 ? `<span class="att-chip ai-mat" onclick="openLessonModal('${les.id}')">✨ ${aiCount} KI-Blatt</span>` : ''}
        ${totalChecks > 0 ? `<span class="att-chip" style="background:#f1f5f9; color:#334155; border-color:#cbd5e1;" onclick="openLessonModal('${les.id}')">☑️ ${totalChecks - openChecks}/${totalChecks}</span>` : ''}
        ${partCount > 0 ? `<span class="att-chip" style="background:#dcfce7; color:#166534; border-color:#86efac;" onclick="openLessonModal('${les.id}')">🙋 ${partCount}</span>` : ''}
      </div>

      <div style="display:flex; gap:5px; margin-top:2px;">
        <button class="btn btn-xs" onclick="openLessonModal('${les.id}')">✏️ Öffnen / Mitarbeit</button>
        <button class="btn btn-xs" onclick="quickShiftLesson('${les.id}')" title="Auf nächsten Kurstermin verschieben">⏭️</button>
        <button class="btn btn-xs btn-purple" onclick="openAiForLessonId('${les.id}')">✨ KI</button>
      </div>
    </div>
  `;
}

function cycleLessonStatus(lessonId) {
  const les = state.lessons.find(l => l.id === lessonId);
  if (!les) return;
  const order = ['planned', 'done', 'cancelled'];
  les.status = order[(order.indexOf(les.status || 'planned') + 1) % order.length];
  commitChange(true);
  renderPlanner();
}

function openTimetableModal() {
  const sel = document.getElementById('ttCourseInput');
  sel.innerHTML = state.courses.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  renderTimetableList();
  openModal('timetableModal');
}

function renderTimetableList() {
  const container = document.getElementById('timetableList');
  const dayNames = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
  if (state.timetable.length === 0) {
    container.innerHTML = '<p class="hint">Noch keine festen Wochenstunden angelegt.</p>';
    return;
  }
  const sorted = [...state.timetable].sort((a, b) => a.dayOfWeek - b.dayOfWeek || (a.slot || '').localeCompare(b.slot || ''));
  container.innerHTML = sorted.map(tt => {
    const c = state.courses.find(x => x.id === tt.courseId);
    return `
      <div class="snapshot-item">
        <span><strong>${dayNames[tt.dayOfWeek]}</strong> &bull; ${escapeHtml(tt.slot || '')} &bull; <strong>${escapeHtml(c ? c.name : 'Kurs')}</strong></span>
        <button class="btn btn-danger btn-xs" onclick="removeTimetableSlot('${tt.id}')">✕</button>
      </div>
    `;
  }).join('');
}

function addTimetableSlot() {
  const dayOfWeek = parseInt(document.getElementById('ttDayInput').value, 10);
  const courseId = document.getElementById('ttCourseInput').value;
  const slot = document.getElementById('ttSlotInput').value.trim();
  if (!courseId) return;
  state.timetable.push({ id: uid('tt'), dayOfWeek, courseId, slot });
  document.getElementById('ttSlotInput').value = '';
  commitChange(true);
  renderTimetableList();
}

function removeTimetableSlot(id) {
  state.timetable = state.timetable.filter(t => t.id !== id);
  commitChange(true);
  renderTimetableList();
}

function applyTimetableToWeek() {
  if (state.timetable.length === 0) {
    openTimetableModal();
    return showToast('Bitte erst deinen festen Wochenstundenplan anlegen.');
  }
  let added = 0;
  state.timetable.forEach(tt => {
    const targetDate = addDaysISO(currentMondayStr, tt.dayOfWeek - 1);
    const exists = state.lessons.some(l => l.date === targetDate && l.courseId === tt.courseId && (l.slot || '') === (tt.slot || ''));
    if (!exists) {
      state.lessons.push({
        id: uid('les'),
        courseId: tt.courseId,
        date: targetDate,
        slot: tt.slot || '',
        topic: '',
        status: 'planned',
        tags: '',
        bookInfo: '',
        cloudLink: '',
        content: '',
        handover: '',
        reflection: '',
        checklist: [],
        attachments: [],
        generatedMaterials: [],
        participationMode: 'symbols',
        participation: {}
      });
      added++;
    }
  });
  commitChange(true);
  renderPlanner();
  showToast(added > 0 ? `${added} Stunden aus deiner Vorlage eingefügt.` : 'Alle Stunden dieser Woche waren bereits angelegt.');
}

function findNextCourseDate(courseId, afterDateIso) {
  const courseSlots = state.timetable.filter(t => t.courseId === courseId);
  if (courseSlots.length > 0) {
    for (let i = 1; i <= 21; i++) {
      const candIso = addDaysISO(afterDateIso, i);
      const dow = parseISODate(candIso).getDay();
      if (courseSlots.some(s => s.dayOfWeek === dow)) return candIso;
    }
  }
  return addDaysISO(afterDateIso, 7);
}

function quickShiftLesson(lessonId) {
  const les = state.lessons.find(l => l.id === lessonId);
  if (!les) return;
  const nextDate = findNextCourseDate(les.courseId, les.date);
  const cascade = confirm(`Stunde „${les.topic || 'Unbenannt'}“ auf ${formatGermanDate(nextDate)} verschieben?\n\nOK = Diese UND alle folgenden Stunden dieses Kurses nach hinten schieben.\nAbbrechen = Vorgang abbrechen.`);
  if (!cascade) return;

  const futureLessons = state.lessons
    .filter(l => l.courseId === les.courseId && l.date >= les.date)
    .sort((a, b) => b.date.localeCompare(a.date));

  futureLessons.forEach(fl => {
    fl.date = findNextCourseDate(fl.courseId, fl.date);
  });

  commitChange(true);
  renderPlanner();
  showToast('Stundenreihe um einen Termin nach hinten verschoben.');
}

/* =========================================================
   STUNDEN-DETAIL-MODAL, MATERIAL-UPLOAD & MITARBEIT
   ========================================================= */
function openLessonModal(lessonId, defaultDate = null) {
  const courseSel = document.getElementById('lesCourseInput');
  courseSel.innerHTML = state.courses.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');

  if (lessonId) {
    const orig = state.lessons.find(l => l.id === lessonId);
    if (!orig) return;
    editingLessonDraft = JSON.parse(JSON.stringify(orig));
    document.getElementById('lessonModalTitle').textContent = 'Stunde bearbeiten & Mitarbeit erfassen';
    document.getElementById('deleteLessonBtn').style.display = 'inline-flex';
    document.getElementById('shiftLessonBtn').style.display = 'inline-flex';
  } else {
    editingLessonDraft = {
      id: uid('les'),
      courseId: getActiveCourse()?.id || state.courses[0]?.id,
      date: defaultDate || toISODate(new Date()),
      slot: '',
      topic: '',
      status: 'planned',
      tags: '',
      bookInfo: '',
      cloudLink: '',
      content: '',
      handover: '',
      reflection: '',
      checklist: [],
      attachments: [],
      generatedMaterials: [],
      participationMode: 'symbols',
      participation: {}
    };
    document.getElementById('lessonModalTitle').textContent = 'Neue Unterrichtsstunde anlegen';
    document.getElementById('deleteLessonBtn').style.display = 'none';
    document.getElementById('shiftLessonBtn').style.display = 'none';
  }

  courseSel.value = editingLessonDraft.courseId;
  document.getElementById('lesDateInput').value = editingLessonDraft.date;
  document.getElementById('lesSlotInput').value = editingLessonDraft.slot || '';
  document.getElementById('lesTopicInput').value = editingLessonDraft.topic || '';
  document.getElementById('lesStatusInput').value = editingLessonDraft.status || 'planned';
  document.getElementById('lesTagsInput').value = editingLessonDraft.tags || '';
  document.getElementById('lesBookInput').value = editingLessonDraft.bookInfo || '';
  document.getElementById('lesLinkInput').value = editingLessonDraft.cloudLink || '';
  document.getElementById('lesContentInput').value = editingLessonDraft.content || '';
  document.getElementById('lesHandoverInput').value = editingLessonDraft.handover || '';
  document.getElementById('lesReflectionInput').value = editingLessonDraft.reflection || '';
  document.getElementById('lesPartModeSelect').value = editingLessonDraft.participationMode || 'symbols';

  renderLessonChecklist();
  renderLessonAttachments();
  renderLessonParticipationList();
  openModal('lessonModal');
}

function renderLessonChecklist() {
  const c = document.getElementById('lesChecklistContainer');
  const items = editingLessonDraft.checklist || [];
  c.innerHTML = items.map((item, idx) => `
    <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; font-size:13px;">
      <input type="checkbox" ${item.done ? 'checked' : ''} onchange="editingLessonDraft.checklist[${idx}].done = this.checked" />
      <span style="flex:1; ${item.done ? 'text-decoration:line-through; color:var(--muted);' : ''}">${escapeHtml(item.text)}</span>
      <button type="button" class="icon-btn" onclick="editingLessonDraft.checklist.splice(${idx},1); renderLessonChecklist();">✕</button>
    </div>
  `).join('');
}

function addLessonCheckItem() {
  const inp = document.getElementById('newCheckItemInput');
  const txt = inp.value.trim();
  if (!txt) return;
  if (!editingLessonDraft.checklist) editingLessonDraft.checklist = [];
  editingLessonDraft.checklist.push({ text: txt, done: false });
  inp.value = '';
  renderLessonChecklist();
}

async function handleMaterialUpload(event) {
  const files = Array.from(event.target.files || []);
  if (files.length === 0) return;

  for (const file of files) {
    const name = file.name;
    const lower = name.toLowerCase();
    showToast(`Lese „${name}“ aus...`);

    try {
      let extractedText = '';
      let kind = 'Dokument';

      if (lower.endsWith('.pdf')) {
        kind = 'PDF-Arbeitsblatt';
        extractedText = await extractTextFromPDF(file);
      } else if (lower.endsWith('.docx')) {
        kind = 'Word-Dokument';
        extractedText = await extractTextFromDocx(file);
      } else if (file.type.startsWith('image/')) {
        kind = 'Buchseite (Foto)';
        extractedText = await extractTextFromImageViaGemini(file);
      } else {
        kind = 'Textdatei';
        extractedText = await file.text();
      }

      const cleaned = (extractedText || '').replace(/\s+\n/g, '\n').trim();
      if (!cleaned) {
        showToast(`Konnte keinen Text in „${name}“ erkennen.`);
        continue;
      }

      if (!editingLessonDraft.attachments) editingLessonDraft.attachments = [];
      editingLessonDraft.attachments.push({
        id: uid('att'),
        name,
        kind,
        text: cleaned.slice(0, 12000)
      });
      renderLessonAttachments();
      showToast(`„${name}“ gespeichert (${Math.max(1, Math.round(cleaned.length / 1024))} KB Text).`);
    } catch (err) {
      alert(`Fehler beim Auslesen von ${name}: ` + (err.message || err));
    }
  }
  event.target.value = '';
}

async function extractTextFromPDF(file) {
  if (!window.pdfjsLib) throw new Error('PDF-Reader noch nicht geladen.');
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageStr = content.items.map(item => item.str).join(' ');
    fullText += `\n--- Seite ${i} ---\n` + pageStr;
  }
  return fullText;
}

async function extractTextFromDocx(file) {
  if (!window.mammoth) throw new Error('Word-Reader noch nicht geladen.');
  const arrayBuffer = await file.arrayBuffer();
  const res = await mammoth.extractRawText({ arrayBuffer });
  return res.value || '';
}

async function extractTextFromImageViaGemini(file) {
  const aiCfg = getAiConfig();
  if (!aiCfg.apiKey) {
    throw new Error('Für das Auslesen abfotografierter Buchseiten bitte erst deinen Gemini API-Key hinterlegen (Button „🔑 API-Key“).');
  }
  const base64Jpeg = await resizeImageToBase64(file, 1400, 0.82);
  const model = resolveAiModel(aiCfg);

  const buildBody = (advanced, model) => {
    const body = {
      contents: [{
        role: 'user',
        parts: [
          { text: 'Lies diese abfotografierte Schulbuchseite / Arbeitsblattseite vollständig und strukturiert als reinen Text aus (Überschriften, Infokästen, Vokabeln, Aufgabenstellungen). Gib nur den extrahierten Inhalt zurück, ohne Einleitung.' },
          { inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } }
        ]
      }]
    };
    // Abschreiben braucht kaum Nachdenken: niedrige Denktiefe spart Zeit und Kosten
    if (advanced && aiSupportsThinkingLevel(model)) {
      body.generationConfig = { thinkingConfig: { thinkingLevel: 'low' } };
    }
    return body;
  };

  const { resp, json, usedFallback } = await geminiGenerate(aiCfg.apiKey, model, buildBody, 120000, showToast);
  if (!resp.ok) throw new Error(json.error?.message || 'Gemini Vision Fehler');
  if (usedFallback) showToast(`⚠️ Text mit dem einfacheren Notfall-Modell ${aiModelLabel(AI_FALLBACK_MODEL)} ausgelesen – bitte kurz prüfen.`);
  return geminiAnswerText(json);
}

function resizeImageToBase64(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round(height * (maxDim / width)); width = maxDim; }
        else { width = Math.round(width * (maxDim / height)); height = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(dataUrl.split(',')[1]);
    };
    img.onerror = reject;
    img.src = url;
  });
}

function renderLessonAttachments() {
  const list = document.getElementById('lesAttachmentsList');
  const atts = editingLessonDraft.attachments || [];
  const aiMats = editingLessonDraft.generatedMaterials || [];

  let html = atts.map((att, idx) => `
    <div class="snapshot-item" style="background:#fff; margin:0;">
      <span>📄 <strong>${escapeHtml(att.name)}</strong> <span style="color:var(--muted);">(${escapeHtml(att.kind)} &bull; ${Math.max(1, Math.round((att.text?.length || 0) / 1024))} KB)</span></span>
      <div style="display:flex; gap:5px;">
        <button type="button" class="btn btn-xs" onclick="openViewAttachment(${idx})">Text ansehen</button>
        <button type="button" class="btn btn-danger btn-xs" onclick="editingLessonDraft.attachments.splice(${idx},1); renderLessonAttachments();">✕</button>
      </div>
    </div>
  `).join('');

  html += aiMats.map((m, idx) => `
    <div class="snapshot-item" style="background:var(--purple-s); border-color:#d8b4fe; margin:0;">
      <span>✨ <strong>${escapeHtml(m.title)}</strong> <span style="color:var(--purple);">(Gespeichertes KI-Material)</span></span>
      <div style="display:flex; gap:5px;">
        <button type="button" class="btn btn-xs btn-purple" onclick="loadSavedMaterialIntoEditor(${idx})">Im Editor öffnen</button>
        <button type="button" class="btn btn-danger btn-xs" onclick="editingLessonDraft.generatedMaterials.splice(${idx},1); renderLessonAttachments();">✕</button>
      </div>
    </div>
  `).join('');

  list.innerHTML = html || '<span class="hint">Noch keine Buchseiten oder Arbeitsblätter hinterlegt.</span>';
}

function openViewAttachment(idx) {
  viewingAttachmentIndex = idx;
  const att = editingLessonDraft.attachments[idx];
  document.getElementById('viewAttTitle').textContent = att.name;
  document.getElementById('viewAttText').value = att.text;
  openModal('viewAttachmentModal');
}

function saveViewingAttachment() {
  if (viewingAttachmentIndex > -1 && editingLessonDraft.attachments[viewingAttachmentIndex]) {
    editingLessonDraft.attachments[viewingAttachmentIndex].text = document.getElementById('viewAttText').value;
    renderLessonAttachments();
  }
  closeModal('viewAttachmentModal');
}

function deleteViewingAttachment() {
  if (viewingAttachmentIndex > -1) {
    editingLessonDraft.attachments.splice(viewingAttachmentIndex, 1);
    renderLessonAttachments();
  }
  closeModal('viewAttachmentModal');
}

function changeLessonPartMode(mode) {
  editingLessonDraft.participationMode = mode;
  renderLessonParticipationList();
}

function renderLessonParticipationList() {
  const courseId = document.getElementById('lesCourseInput').value;
  editingLessonDraft.courseId = courseId;
  const course = state.courses.find(c => c.id === courseId);
  const container = document.getElementById('lesParticipationContainer');
  if (!course || course.students.length === 0) {
    container.innerHTML = '<p class="hint" style="padding:10px;">In diesem Kurs sind noch keine Schüler angelegt.</p>';
    return;
  }

  const mode = editingLessonDraft.participationMode || 'symbols';
  if (!editingLessonDraft.participation) editingLessonDraft.participation = {};

  const sorted = [...course.students].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  container.innerHTML = sorted.map(stu => {
    const entry = editingLessonDraft.participation[stu.id] || { val: '', note: '' };
    let controlHtml = '';

    if (mode === 'symbols') {
      const syms = ['++', '+', 'o', '-', '--'];
      controlHtml = `<div style="display:flex; gap:3px;">` + syms.map(sym => `
        <button type="button" class="sym-btn ${entry.val === sym ? 'active' : ''}" onclick="setStudentPartVal('${stu.id}', '${sym}')">${sym}</button>
      `).join('') + `</div>`;
    } else if (mode === 'grades') {
      controlHtml = `<input type="text" class="form-control" style="width:74px; padding:4px 6px; text-align:center;" placeholder="z. B. 2+" value="${escapeHtml(entry.val || '')}" oninput="setStudentPartText('${stu.id}', this.value)" />`;
    } else if (mode === 'points') {
      controlHtml = `<input type="number" step="0.5" class="form-control" style="width:74px; padding:4px 6px; text-align:center;" placeholder="Pkt." value="${escapeHtml(entry.val || '')}" oninput="setStudentPartText('${stu.id}', this.value)" />`;
    } else {
      controlHtml = `<span style="font-size:11.5px; color:var(--muted);">Notiz →</span>`;
    }

    return `
      <div class="part-row">
        <div>
          <strong>${escapeHtml(formatDisplayName(stu.name))}</strong>
          ${stu.subClass ? `<span style="font-size:11px; color:var(--muted);">(${escapeHtml(stu.subClass)})</span>` : ''}
        </div>
        <div>${controlHtml}</div>
        <div>
          <input type="text" class="form-control" style="padding:4px 7px; font-size:12px;" placeholder="Kurznotiz..." value="${escapeHtml(entry.note || '')}" oninput="setStudentPartNote('${stu.id}', this.value)" />
        </div>
      </div>
    `;
  }).join('');
}

function setStudentPartVal(stuId, sym) {
  if (!editingLessonDraft.participation[stuId]) editingLessonDraft.participation[stuId] = { val: '', note: '' };
  editingLessonDraft.participation[stuId].val = (editingLessonDraft.participation[stuId].val === sym) ? '' : sym;
  renderLessonParticipationList();
}

function setStudentPartText(stuId, val) {
  if (!editingLessonDraft.participation[stuId]) editingLessonDraft.participation[stuId] = { val: '', note: '' };
  editingLessonDraft.participation[stuId].val = val.trim();
}

function setStudentPartNote(stuId, note) {
  if (!editingLessonDraft.participation[stuId]) editingLessonDraft.participation[stuId] = { val: '', note: '' };
  editingLessonDraft.participation[stuId].note = note;
}

function symbolToNumericGrade(sym, scale) {
  const map16 = { '++': 1.0, '+': 2.0, 'o': 3.0, '-': 4.0, '--': 5.0 };
  const map15 = { '++': 14, '+': 11, 'o': 8, '-': 5, '--': 2 };
  if (scale === '1-6') {
    if (map16[sym] !== undefined) return map16[sym];
    return parseGradeValue(sym, '1-6', null);
  } else {
    if (map15[sym] !== undefined) return map15[sym];
    return parseGradeValue(sym, '0-15', null);
  }
}

function pushLessonParticipationToGrades() {
  saveLesson(false);
  const course = state.courses.find(c => c.id === editingLessonDraft.courseId);
  if (!course) return;
  const oralCat = course.categories[1] || course.categories[0];
  const assId = uid('ass');
  const title = `Mitarbeit ${formatGermanDate(editingLessonDraft.date)}`;

  course.assessments.push({
    id: assId,
    title,
    categoryId: oralCat.id,
    weight: 0.25,
    date: editingLessonDraft.date,
    mode: 'direct',
    maxPoints: 0
  });

  course.students.forEach(stu => {
    const entry = editingLessonDraft.participation?.[stu.id];
    if (entry && entry.val) {
      const num = symbolToNumericGrade(entry.val, course.scale);
      if (num !== null) {
        stu.grades[assId] = course.scale === '1-6' ? num.toFixed(1).replace('.', ',') : String(Math.round(num));
      }
    }
  });

  commitChange(true);
  renderGrades();
  showToast(`„${title}“ (Gew. 0,25x) in den Notenrechner übernommen!`);
}

function saveLesson(closeAfter = true) {
  editingLessonDraft.courseId = document.getElementById('lesCourseInput').value;
  editingLessonDraft.date = document.getElementById('lesDateInput').value;
  editingLessonDraft.slot = document.getElementById('lesSlotInput').value.trim();
  editingLessonDraft.topic = document.getElementById('lesTopicInput').value.trim();
  editingLessonDraft.status = document.getElementById('lesStatusInput').value;
  editingLessonDraft.tags = document.getElementById('lesTagsInput').value.trim();
  editingLessonDraft.bookInfo = document.getElementById('lesBookInput').value.trim();
  editingLessonDraft.cloudLink = document.getElementById('lesLinkInput').value.trim();
  editingLessonDraft.content = document.getElementById('lesContentInput').value;
  editingLessonDraft.handover = document.getElementById('lesHandoverInput').value.trim();
  editingLessonDraft.reflection = document.getElementById('lesReflectionInput').value.trim();

  const idx = state.lessons.findIndex(l => l.id === editingLessonDraft.id);
  if (idx > -1) state.lessons[idx] = editingLessonDraft;
  else state.lessons.push(editingLessonDraft);

  commitChange(true);
  renderPlanner();
  if (closeAfter) {
    closeModal('lessonModal');
    showToast('Stunde gespeichert.');
  }
}

function deleteEditingLesson() {
  if (!editingLessonDraft || !confirm('Diese Stunde wirklich löschen?')) return;
  state.lessons = state.lessons.filter(l => l.id !== editingLessonDraft.id);
  commitChange(true);
  renderPlanner();
  closeModal('lessonModal');
}

function shiftEditingLesson() {
  saveLesson(false);
  closeModal('lessonModal');
  quickShiftLesson(editingLessonDraft.id);
}

function openEpochalCalcModal() {
  const today = toISODate(new Date());
  const sixWeeksAgo = addDaysISO(today, -42);
  document.getElementById('epFromDate').value = sixWeeksAgo;
  document.getElementById('epToDate').value = today;
  renderEpochalPreview();
  openModal('epochalCalcModal');
}

function computeEpochalSuggestions() {
  const course = getActiveCourse();
  const from = document.getElementById('epFromDate').value;
  const to = document.getElementById('epToDate').value;
  const relevantLessons = state.lessons.filter(l =>
    l.courseId === course.id && (!from || l.date >= from) && (!to || l.date <= to)
  );

  return course.students.map(stu => {
    const vals = [];
    const notes = [];
    relevantLessons.forEach(les => {
      const entry = les.participation?.[stu.id];
      if (!entry) return;
      if (entry.val) {
        const n = symbolToNumericGrade(entry.val, course.scale);
        if (n !== null) vals.push(n);
      }
      if (entry.note) notes.push(`${formatGermanDate(les.date).slice(0, 5)}: ${entry.note}`);
    });
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    return { student: stu, count: vals.length, avg, notes };
  });
}

function renderEpochalPreview() {
  const course = getActiveCourse();
  const rows = computeEpochalSuggestions();
  document.getElementById('epochalPreviewTable').innerHTML = `
    <table>
      <thead>
        <tr>
          <th style="text-align:left;">Name</th>
          <th>Erfasste Stunden</th>
          <th>Vorschlag</th>
          <th style="text-align:left;">Gesammelte Beobachtungs-Notizen</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td style="text-align:left;"><strong>${escapeHtml(formatDisplayName(r.student.name))}</strong></td>
            <td>${r.count}x</td>
            <td><strong>${formatGrade(r.avg, course.scale)}</strong></td>
            <td style="text-align:left; font-size:12px; color:var(--muted);">${escapeHtml(r.notes.join(' | ') || '–')}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function transferEpochalToGrades() {
  const course = getActiveCourse();
  const rows = computeEpochalSuggestions();
  const oralCat = course.categories[1] || course.categories[0];
  const title = document.getElementById('epAssTitle').value.trim() || 'Epochalnote';
  const assId = uid('ass');

  course.assessments.push({
    id: assId,
    title,
    categoryId: oralCat.id,
    weight: 1,
    date: toISODate(new Date()),
    mode: 'direct',
    maxPoints: 0
  });

  rows.forEach(r => {
    if (r.avg !== null) {
      r.student.grades[assId] = course.scale === '1-6'
        ? r.avg.toFixed(1).replace('.', ',')
        : String(Math.round(r.avg));
    }
  });

  closeModal('epochalCalcModal');
  commitChange(true);
  renderGrades();
  showToast(`„${title}“ erfolgreich in den Notenrechner übernommen!`);
}

/* =========================================================
   KI-ASSISTENT & LIVE-ARBEITSBLATT-EDITOR
   ========================================================= */
function getAiConfig() {
  try { return JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || '{}'); } catch (e) { return {}; }
}

function resolveAiModel(cfg) {
  return AI_MODEL_OPTIONS.some(m => m.id === (cfg || {}).model) ? cfg.model : AI_DEFAULT_MODEL;
}

function openAiSettingsModal() {
  const cfg = getAiConfig();
  document.getElementById('geminiApiKeyInput').value = cfg.apiKey || '';

  const modelSel = document.getElementById('geminiModelSelect');
  modelSel.innerHTML = AI_MODEL_OPTIONS.map(m => `<option value="${m.id}">${escapeHtml(m.label)}</option>`).join('');
  modelSel.value = resolveAiModel(cfg);

  const thinkSel = document.getElementById('geminiThinkingSelect');
  thinkSel.innerHTML = AI_THINKING_OPTIONS.map(o => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join('');
  thinkSel.value = AI_THINKING_OPTIONS.some(o => o.id === cfg.thinking) ? cfg.thinking : 'high';

  document.getElementById('aiProfileInput').value = cfg.profile || '';
  openModal('aiSettingsModal');
}

function saveAiSettings() {
  const apiKey = document.getElementById('geminiApiKeyInput').value.trim();
  const model = document.getElementById('geminiModelSelect').value;
  const thinking = document.getElementById('geminiThinkingSelect').value;
  const profile = document.getElementById('aiProfileInput').value.trim();
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify({ apiKey, model, thinking, profile }));
  closeModal('aiSettingsModal');
  showToast('KI-Einstellungen lokal gespeichert.');
}

function openAiAssistantModal(preselectCourseId = null, preselectLessonId = null) {
  activeAiLessonId = preselectLessonId;
  const sel = document.getElementById('aiCourseSelect');
  sel.innerHTML = state.courses.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  if (preselectCourseId) sel.value = preselectCourseId;
  else if (getActiveCourse()) sel.value = getActiveCourse().id;

  renderAiContextLessons();
  if (document.getElementById('wsBlocksContainer').children.length === 0) {
    createBlankWorksheet();
  }
  setPointsVisible(showPoints);
  openModal('aiAssistantModal');
}

function openAiForLessonId(lessonId) {
  const les = state.lessons.find(l => l.id === lessonId);
  openAiAssistantModal(les?.courseId, lessonId);
}

function openAiFromCurrentLesson() {
  saveLesson(false);
  const cId = editingLessonDraft.courseId;
  const lId = editingLessonDraft.id;
  closeModal('lessonModal');
  openAiAssistantModal(cId, lId);
}

function renderAiContextLessons() {
  const courseId = document.getElementById('aiCourseSelect').value;
  const course = state.courses.find(c => c.id === courseId);
  if (course) {
    document.getElementById('wsHeaderSubject').textContent = course.name;
    document.getElementById('wsMetaClass').textContent = course.name;
    document.getElementById('wsMetaDate').textContent = formatGermanDate(toISODate(new Date()));
  }

  const lessons = state.lessons
    .filter(l => l.courseId === courseId)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 12);

  const container = document.getElementById('aiContextLessonsList');
  if (lessons.length === 0) {
    container.innerHTML = '<span class="hint">Für diesen Kurs sind noch keine Stunden im Planer gespeichert.</span>';
    return;
  }

  container.innerHTML = lessons.map((les, idx) => {
    const checked = activeAiLessonId ? (les.id === activeAiLessonId || idx < 4) : (idx < 4);
    const extras = [];
    if (les.bookInfo) extras.push('📖 Buchseiten');
    if (les.attachments?.length) extras.push(`📎 ${les.attachments.length} Material`);
    if (les.generatedMaterials?.length) extras.push(`✨ ${les.generatedMaterials.length} KI-Blatt`);

    return `
      <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; font-weight:400; cursor:pointer; padding:3px 4px; border-radius:5px; background:${checked ? '#f8fafc' : 'transparent'};">
        <input type="checkbox" class="ai-ctx-cb" value="${les.id}" ${checked ? 'checked' : ''} />
        <span><strong>${formatGermanDate(les.date)}</strong>: ${escapeHtml(les.topic || 'Ohne Thema')} <span style="color:var(--muted);">${extras.join(' · ')}</span></span>
      </label>
    `;
  }).join('');
}

function buildAiPromptPayload() {
  const cfg = getAiConfig();
  const courseId = document.getElementById('aiCourseSelect').value;
  const course = state.courses.find(c => c.id === courseId);
  const type = document.getElementById('aiPresetType').value;
  const custom = document.getElementById('aiCustomPrompt').value.trim();
  const withPoints = AI_POINT_PRESETS.includes(type);

  const selectedIds = Array.from(document.querySelectorAll('.ai-ctx-cb:checked')).map(cb => cb.value);
  const selectedLessons = state.lessons
    .filter(l => selectedIds.includes(l.id))
    .sort((a, b) => a.date.localeCompare(b.date));

  const typeDescriptions = {
    worksheet: 'Erstelle ein abwechslungsreiches, didaktisch hochwertiges Übungs- und Arbeitsblatt für Schülerinnen und Schüler inklusive Lösungen.',
    diff_worksheet: 'Erstelle ein differenziertes Arbeitsblatt mit Basis-Aufgaben für alle und einer klar gekennzeichneten Sternchen-Aufgabe (★) für schnellere Lernende, inklusive Lösungen.',
    test: 'Erstelle einen kompakten 10–15-minütigen Vokabel-, Grammatik- oder Wissenstest mit klaren Punktzahlen pro Aufgabe und Lösungen.',
    exam: 'Erstelle eine vollständige Klassenarbeit gegliedert nach Anforderungsbereichen (AFB I, II, III) inklusive Erwartungshorizont, Punkteverteilung und Notenschlüssel.',
    full_lesson: 'Plane auf Grundlage der letzten Stunde(n) und Übergabenotizen eine komplette, direkt einsetzbare nächste Unterrichtsstunde (Einstieg, Erarbeitung, Sicherung mit Zeitangaben, Sozialformen und Tafelbild).',
    lesson_phase: 'Erstelle auf Grundlage der letzten Stunde(n) eine gezielte, direkt einsetzbare Stundenphase (z. B. motivierender Einstieg, kooperative Erarbeitung oder Sicherungsübung) inklusive Material.',
    vocab_box: 'Erstelle einen übersichtlichen, schülergerechten Vokabel- und Merkkasten mit Beispielsätzen und Merkhilfen auf Basis der hinterlegten Buchseiten und Stunden.'
  };

  let contextText = `KURS / KLASSENSTUFE: ${course ? course.name : 'Unbekannt'}\n`;
  if (cfg.profile) contextText += `PROFIL DER LEHRKRAFT / SCHULE: ${cfg.profile}\n`;
  contextText += `AUFGABENTYP: ${typeDescriptions[type] || type}\n`;
  contextText += `PUNKTE UND NOTENFELD: ${withPoints ? 'ja, vergib Punkte pro Aufgabe (Feld "points")' : 'nein, setze "points" bei allen Aufgaben auf 0'}\n`;
  if (custom) contextText += `BESONDERER WUNSCH DER LEHRKRAFT: ${custom}\n`;
  const targetMinutes = getAiDurationMinutes();
  if (targetMinutes) {
    const pagesLo = Math.max(1, Math.floor(targetMinutes / 20));
    const pagesHi = Math.max(pagesLo, Math.ceil(targetMinutes / 20));
    const pagesText = pagesLo === pagesHi ? `${pagesLo}` : `${pagesLo}–${pagesHi}`;
    contextText += `GEWÜNSCHTE BEARBEITUNGSDAUER: ca. ${targetMinutes} Minuten für eine durchschnittliche Schülerin bzw. einen durchschnittlichen Schüler der Klassenstufe (Richtwert für den Umfang: ca. ${pagesText} A4-Seiten). Diese Vorgabe hat Vorrang vor Zeitangaben im Aufgabentyp.\n`;
  } else {
    contextText += `GEWÜNSCHTE BEARBEITUNGSDAUER: keine Vorgabe, wähle einen für den Aufgabentyp üblichen Umfang.\n`;
  }

  contextText += `\n--- BISHERIGE STUNDEN, LEHRWERKSSEITEN & GEDÄCHTNIS ---\n`;
  if (selectedLessons.length === 0) {
    contextText += `(Keine konkreten Stunden ausgewählt – erstelle ein passendes Material zum Kurs „${course?.name || ''}“.)\n`;
  } else {
    selectedLessons.forEach(les => {
      contextText += `\n[Datum: ${formatGermanDate(les.date)} | Thema: ${les.topic || '–'}]\n`;
      if (les.bookInfo) contextText += `Lehrwerk/Seiten: ${les.bookInfo}\n`;
      if (les.content) contextText += `Stundeninhalt: ${les.content}\n`;
      if (les.handover) contextText += `Übergabe/Wiederholungsbedarf: ${les.handover}\n`;
      (les.attachments || []).forEach(att => {
        contextText += `Hinterlegtes Material (${att.name}):\n${att.text.slice(0, 3500)}\n`;
      });
      (les.generatedMaterials || []).forEach(gm => {
        contextText += `Bereits erstelltes KI-Material („${gm.title}“ – bitte sinnvoll darauf aufbauen, nicht 1:1 wiederholen):\n${gm.summary || ''}\n`;
      });
    });
  }

  const systemInstruction = `Du bist ein erfahrener Fachdidaktiker und Schulbuchautor für deutsche Schulen (Schwerpunkt Sekundarstufe I). Du erstellst sofort einsetzbare, fachlich korrekte und altersgerechte Unterrichtsmaterialien.

QUALITÄTSREGELN
- Fachliche Korrektheit hat Vorrang. Erfinde keine Fakten, Zitate oder Quellen. Rechne und prüfe alle Lösungen vor der Ausgabe nach.
- Passe Sprache, Schwierigkeit und Umfang an die Klassenstufe aus dem Kursnamen an. Bei Fremdsprachen: Arbeitsanweisungen und Vokabular auf dem Lernstand der Stufe halten.
- Bau ausschließlich auf dem auf, was laut Stundenkontext tatsächlich behandelt wurde. Setze nichts voraus, was nicht dort steht. Nutze Wortschatz, Strukturen und Beispiele aus den genannten Buchseiten und Materialien. Greife den Wiederholungsbedarf aus den Übergabenotizen gezielt auf.
- Fehlen wichtige Informationen (z. B. Klassenstufe, Lernziel), triff eine sinnvolle Annahme und nenne sie kurz im Feld "notes".
- Gliedere vom Einfachen zum Komplexen. Mische Aufgabentypen sinnvoll (Reproduktion, Anwendung, Transfer). Bei Klassenarbeiten nach Anforderungsbereichen I–III.
- Formuliere Aufgabenstellungen vollständig, eindeutig und mit Beispiel, wo das Verständnis hilft. Keine vagen Aufträge wie "Übe das Thema".
- Differenzierung: Eine Sternchen-Aufgabe (★) kennzeichnest du im Label.
- Lösungen sind vollständig. Bei Freitext gibst du einen Erwartungshorizont mit den erwarteten Inhalten bzw. Bewertungskriterien an.

UMFANG UND DAUER
- Steht im Kontext eine GEWÜNSCHTE BEARBEITUNGSDAUER, plane die Aufgaben so, dass ihre geschätzten Zeiten zusammen etwa diese Dauer ergeben (Abweichung höchstens 10 %). Schätze realistisch für eine durchschnittliche Schülerin bzw. einen durchschnittlichen Schüler der Klassenstufe und trage die Zeit je Aufgabe in "minutes" ein.
- Längere Materialien gliederst du in nachvollziehbare Teile (z. B. Teil A: Wiederholen, Teil B: Anwenden, Teil C: Transfer), steigerst die Schwierigkeit allmählich und variierst die Aufgabentypen. Fülle nichts mit Wiederholungen oder Leerlauf auf: Jede Aufgabe braucht einen eigenen Lernzweck.
- Ohne Zeitvorgabe wählst du einen für den Aufgabentyp üblichen Umfang.

ANTWORTFORMAT
Antworte ausschließlich als JSON-Objekt (ohne Markdown-Rahmen) mit den Feldern:
title (Titel), notes (Annahmen, sonst leer) und blocks. Jeder Eintrag in blocks hat: label (z. B. "Aufgabe 1: Lückentext", ohne Punkte), type, points (ganze Zahl), minutes (geschätzte Bearbeitungszeit in Minuten, ganze Zahl), html (Aufgabenstellung), lines (ganze Zahl), solutionHtml (Lösung) und optional figure (Grafik, siehe unten).

AUFGABENTYPEN (Feld "type")
info = Merkkasten oder Infotext, luecke = Lückentext, zuordnung = Zuordnung/Verbinden, auswahl = Multiple Choice/Ankreuzen, freitext = Schreibaufgabe oder Antwort in Sätzen, fehlersuche = Fehler finden und korrigieren, sonstige = alles andere.

FORMAT UND LAYOUT
- Du machst KEINE Layoutangaben. Das Layout übernimmt die App.
- "lines" (Schreiblinien) nur bei freitext und fehlersuche, sonst 0. Bei freitext 2 bis 10 Zeilen je nach erwarteter Antwortlänge.
- Lücken im Text schreibst du als <span class='blank-inline'></span>.
- Erlaubtes HTML: p, b, i, u, br, ul, ol, li, table, tr, th, td, span. Keine Skripte, keine Styles, keine Bilder und kein SVG im html. Grafiken nur über das Feld "figure". Wiederhole die Aufgabenüberschrift nicht im html, die App druckt das label als Überschrift.
- Punkte: Vergib Punkte pro Aufgabe nur, wenn im Kontext "PUNKTE UND NOTENFELD: ja" steht. Sonst überall 0. Die Gesamtpunktzahl berechnet die App.
- Schreibe keine Namen von Schülerinnen und Schülern in die Materialien.

${getFigurePromptGuide()}`;

  return { systemInstruction, contextText, course, type };
}

function aiSupportsThinkingLevel(model) {
  return /^gemini-4-/.test(model || '');
}

/* Ein Aufruf an die Gemini-API (Key im Header, nicht in der URL) */
async function geminiFetch(apiKey, model, body, timeoutMs = 300000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal: controller.signal,
        body: JSON.stringify(body)
      }
    );
    const json = await resp.json().catch(() => ({}));
    return { resp, json };
  } finally {
    clearTimeout(timer);
  }
}

/* Überlastung (429/503): bis zu 4 Wiederholungen mit wachsender Wartezeit, danach einmal Flash als Notlösung */
const AI_RETRY_DELAYS_S = [2, 4, 8, 16];
const AI_FALLBACK_MODEL = 'gemini-3.8-flash';

function isGeminiOverloaded(resp) {
  return resp.status === 429 || resp.status === 503;
}

function aiModelLabel(model) {
  const opt = AI_MODEL_OPTIONS.find(m => m.id === model);
  return opt ? opt.label.replace(/\s*\(.*\)\s*$/, '') : model;
}

async function geminiFetchWithRetry(apiKey, model, body, timeoutMs, onStatus) {
  let result = await geminiFetch(apiKey, model, body, timeoutMs);
  for (let i = 0; i < AI_RETRY_DELAYS_S.length && isGeminiOverloaded(result.resp); i++) {
    const sec = AI_RETRY_DELAYS_S[i];
    if (onStatus) onStatus(`⏳ Server ausgelastet, neuer Versuch in ${sec} s… (Versuch ${i + 2} von ${AI_RETRY_DELAYS_S.length + 1})`);
    await new Promise(r => setTimeout(r, sec * 1000));
    result = await geminiFetch(apiKey, model, body, timeoutMs);
  }
  return result;
}

/* buildBody(advanced, model) baut den Request; liefert { resp, json, usedFallback, model } */
async function geminiGenerate(apiKey, model, buildBody, timeoutMs, onStatus) {
  const attempt = async (m, withRetry) => {
    const send = (body) => withRetry
      ? geminiFetchWithRetry(apiKey, m, body, timeoutMs, onStatus)
      : geminiFetch(apiKey, m, body, timeoutMs);
    let r = await send(buildBody(true, m));
    // Falls Schema oder Denktiefe-Feld abgelehnt werden: einmal ohne Zusatzoptionen erneut versuchen
    if (!r.resp.ok && r.resp.status === 400) {
      console.warn('Gemini 400 mit Zusatzoptionen, Wiederholung ohne:', r.json.error?.message);
      r = await send(buildBody(false, m));
    }
    return r;
  };

  const r = await attempt(model, true);
  if (isGeminiOverloaded(r.resp) && !/flash/i.test(model)) {
    if (onStatus) onStatus(`⚠️ ${aiModelLabel(model)} ist weiterhin ausgelastet. Letzter Versuch mit dem einfacheren Modell ${aiModelLabel(AI_FALLBACK_MODEL)}…`);
    const fb = await attempt(AI_FALLBACK_MODEL, false);
    return { ...fb, usedFallback: true, model: AI_FALLBACK_MODEL };
  }
  return { ...r, usedFallback: false, model };
}

/* Nimmt nur die Antworttexte, keine Denk-Teile */
function geminiAnswerText(json) {
  if (json.promptFeedback?.blockReason) {
    throw new Error('Anfrage von Gemini blockiert: ' + json.promptFeedback.blockReason);
  }
  const cand = json.candidates?.[0];
  if (!cand) throw new Error('Keine Antwort von Gemini erhalten.');
  if (cand.finishReason === 'MAX_TOKENS') {
    throw new Error('Die Antwort wurde abgeschnitten. Bitte Denktiefe verringern oder weniger Stunden als Kontext wählen.');
  }
  const parts = cand.content?.parts || [];
  return parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
}

function parseAiJson(rawText) {
  const cleaned = String(rawText || '').replace(/^\s*```json\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    throw new Error('Die Antwort war kein gültiges JSON. Bitte erneut versuchen.');
  }
}

async function runAiGeneration() {
  const aiCfg = getAiConfig();
  if (!aiCfg.apiKey) {
    openAiSettingsModal();
    return showToast('Bitte zuerst deinen Google AI Studio API-Key eintragen.');
  }

  const btn = document.getElementById('aiGenerateBtn');
  const status = document.getElementById('aiStatusBanner');
  btn.disabled = true;
  status.style.display = 'block';
  status.textContent = '⏳ Gemini wertet deine Stunden, Buchseiten und Materialien aus und baut das Arbeitsblatt...';

  const { systemInstruction, contextText, course, type } = buildAiPromptPayload();
  const model = resolveAiModel(aiCfg);

  const buildBody = (advanced, model) => {
    // Hinweis: temperature/top_p/top_k werden bei Gemini 4 nicht gesetzt (Server ignoriert sie bzw. meldet Fehler).
    const generationConfig = { responseMimeType: 'application/json' };
    if (advanced) {
      generationConfig.responseJsonSchema = AI_WORKSHEET_SCHEMA;
      if (aiSupportsThinkingLevel(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: aiCfg.thinking || 'high' };
      }
    }
    return {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: contextText }] }],
      generationConfig
    };
  };

  try {
    const { resp, json, usedFallback } = await geminiGenerate(
      aiCfg.apiKey, model, buildBody, 300000, (msg) => { status.textContent = msg; }
    );
    if (!resp.ok) throw new Error(json.error?.message || `API-Fehler (${resp.status})`);

    const parsed = parseAiJson(geminiAnswerText(json));
    await ensureFigureAssets((parsed.blocks || []).map(b => b && b.figure && b.figure.kind));
    const { totalMinutes } = renderGeneratedSheetInEditor(parsed, course, type);
    const repair = await repairProblemFigures(aiCfg, model, systemInstruction, (msg) => { status.textContent = msg; });

    const pages = estimateWorksheetPages();
    const target = getAiDurationMinutes();
    let info = `✅ Fertig! Umfang: ca. ${formatPages(pages.student)} A4-Seite(n) als Schülerblatt, ca. ${formatPages(pages.withSolutions)} mit Lösungen.`;
    if (totalMinutes > 0) info += ` Geschätzte Bearbeitungszeit: ca. ${totalMinutes} Min.` + (target ? ` (Ziel: ${target} Min.)` : '') + '.';
    const note = parsed.notes ? ` Hinweis der KI: ${parsed.notes}` : '';
    const fallbackNote = usedFallback
      ? `⚠️ Notlösung: ${aiModelLabel(model)} war ausgelastet, dieses Blatt wurde mit dem einfacheren Modell ${aiModelLabel(AI_FALLBACK_MODEL)} erstellt – bitte genau prüfen oder später erneut generieren. `
      : '';
    const repairNote = repair.tried ? ` Grafiken automatisch nachgebessert: ${repair.fixed} von ${repair.tried}.` : '';
    status.textContent = fallbackNote + info + repairNote + ' Du kannst jetzt direkt im Blatt klicken und alles anpassen.' + note;
  } catch (err) {
    const msg = err.name === 'AbortError'
      ? 'Zeitüberschreitung (5 Minuten). Bitte erneut versuchen oder die Denktiefe senken.'
      : (err.message || err);
    status.textContent = '❌ Fehler: ' + msg;
  } finally {
    btn.disabled = false;
  }
}

/* ---------- Grafiken mit der KI nachbessern oder neu erstellen ---------- */

function brokenAiFigure(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return { kind: 'broken', size: 'medium', caption: '', spec: {}, raw: { kind: String(raw.kind || ''), specJson: String(raw.specJson || '').slice(0, 20000) } };
}

/* Text der Aufgabe ohne Bedienelemente und Grafikbeschriftungen */
function worksheetBlockText(block) {
  const clone = block.querySelector('.ws-block-body').cloneNode(true);
  clone.querySelectorAll('figure, .no-print').forEach(el => el.remove());
  return clone.innerText.replace(/\s+/g, ' ').trim().slice(0, 1500);
}

/* tasks: [{ el, problem, wish }] → ersetzt die Grafiken; liefert Anzahl erfolgreich ersetzter */
async function aiRewriteFigures(aiCfg, model, systemInstruction, tasks, onStatus) {
  const items = tasks.map((t, i) => {
    const data = readFigureData(t.el) || {};
    const block = t.el.closest('.ws-block');
    return {
      index: i,
      aufgabe: block ? (block.querySelector('.ws-task-head strong')?.textContent || '') + ': ' + worksheetBlockText(block) : '',
      bisherigeGrafik: data.kind === 'broken' ? data.raw : { kind: data.kind, size: data.size, caption: data.caption, specJson: JSON.stringify(data.spec) },
      problem: t.problem || '',
      wunsch: t.wish || ''
    };
  });
  const schema = {
    type: 'object',
    properties: {
      figures: {
        type: 'array',
        items: { type: 'object', properties: { index: { type: 'integer' }, figure: AI_FIGURE_SCHEMA }, required: ['index', 'figure'] }
      }
    },
    required: ['figures']
  };
  const prompt = `Überarbeite die folgenden Grafiken eines Arbeitsblatts. Behebe die genannten Probleme bzw. setze den Wunsch der Lehrkraft um. Halte dich exakt an die Datenformate aus den Regeln (Abschnitt GRAFIKEN). Wähle einen anderen kind, wenn der bisherige nicht passt. Antworte als JSON {"figures":[{"index":…,"figure":{kind,size,caption,specJson}}]}.\n\n${JSON.stringify(items, null, 1)}`;
  const buildBody = (advanced, m) => {
    const generationConfig = { responseMimeType: 'application/json' };
    if (advanced) {
      generationConfig.responseJsonSchema = schema;
      if (aiSupportsThinkingLevel(m)) generationConfig.thinkingConfig = { thinkingLevel: aiCfg.thinking || 'high' };
    }
    return {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig
    };
  };
  const { resp, json } = await geminiGenerate(aiCfg.apiKey, model, buildBody, 180000, onStatus);
  if (!resp.ok) throw new Error(json.error?.message || `API-Fehler (${resp.status})`);
  const parsed = parseAiJson(geminiAnswerText(json));
  const results = Array.isArray(parsed.figures) ? parsed.figures : [];
  await ensureFigureAssets(results.map(r => r && r.figure && r.figure.kind));
  let fixed = 0;
  results.forEach(r => {
    const t = tasks[Number(r.index)];
    const fig = r && normalizeAiFigure(r.figure);
    if (!t || !fig) return;
    t.el.dataset.figure = JSON.stringify(fig);
    renderFigureInto(t.el);
    refreshFigureWarnings(t.el.parentElement);
    if (!t.el.classList.contains('ws-figure-error') && !t.el.querySelector('.ws-figure-warn')) fixed++;
  });
  return fixed;
}

/* Nach dem Generieren: Grafiken mit Fehlern oder Layoutwarnungen einmal von der KI nachbessern lassen */
async function repairProblemFigures(aiCfg, model, systemInstruction, onStatus) {
  const tasks = [];
  document.querySelectorAll('#wsBlocksContainer figure.ws-figure').forEach(el => {
    if (el.classList.contains('ws-figure-loading')) return;
    const err = el.querySelector('.ws-figure-errmsg');
    const warn = el.querySelector('.ws-figure-warn');
    if (el.classList.contains('ws-figure-error') || err || warn) {
      tasks.push({ el, problem: (err || warn || el).textContent.replace(/^⚠️\s*/, '').slice(0, 300) });
    }
  });
  if (!tasks.length) return { tried: 0, fixed: 0 };
  if (onStatus) onStatus(`🛠️ ${tasks.length} Grafik(en) mit Problemen – die KI bessert sie nach…`);
  try {
    const fixed = await aiRewriteFigures(aiCfg, model, systemInstruction, tasks, onStatus);
    return { tried: tasks.length, fixed };
  } catch (e) {
    console.warn('Nachbesserung fehlgeschlagen:', e);
    return { tried: tasks.length, fixed: 0 };
  }
}

/* Knopf „🔄 KI" an einer Grafik */
async function regenerateFigureWithAi(btn) {
  const el = btn.closest('figure.ws-figure');
  const aiCfg = getAiConfig();
  if (!aiCfg.apiKey) {
    openAiSettingsModal();
    return showToast('Bitte zuerst deinen Google AI Studio API-Key eintragen.');
  }
  const wish = prompt('Was soll an der Grafik anders werden?\n(z. B. „mehr Lücken", „als Karte statt Schaubild", „Werte von 2023") – leer lassen für eine neue Variante');
  if (wish === null) return;
  const { systemInstruction } = buildAiPromptPayload();
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = '⏳';
  try {
    const n = await aiRewriteFigures(aiCfg, resolveAiModel(aiCfg), systemInstruction,
      [{ el, wish: wish.trim() || 'Erstelle eine neue, gut passende Variante dieser Grafik.' }], null);
    showToast(n ? 'Grafik aktualisiert.' : 'Die KI hat keine verwendbare Grafik geliefert – bitte erneut versuchen.');
  } catch (e) {
    showToast('Fehler: ' + (e.message || e));
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

/* Entfernt Skripte, Event-Handler und Styles aus KI-HTML (template-HTML ist inert, es wird nichts ausgeführt) */
function sanitizeAiHtml(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html ?? '');
  tpl.content.querySelectorAll('script,style,iframe,object,embed,link,meta,form,img,svg').forEach(el => el.remove());
  tpl.content.querySelectorAll('*').forEach(el => {
    Array.from(el.attributes).forEach(attr => {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'style' || /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    });
  });
  return tpl.innerHTML;
}

function formatPoints(n) {
  return String(n).replace('.', ',');
}

/* Gewünschte Bearbeitungsdauer aus dem Eingabefeld (leer = automatisch) */
function getAiDurationMinutes() {
  const el = document.getElementById('aiDurationInput');
  const n = el ? parseInt(el.value, 10) : NaN;
  if (!n || n < 1) return 0;
  return Math.min(Math.max(n, 5), 180);
}

function setAiDuration(value) {
  const el = document.getElementById('aiDurationInput');
  if (el) el.value = value === '' ? '' : String(value);
}

/* Schätzt den Seitenumfang im Druck: Kopie des Blatts in A4-Satzbreite (186 mm) messen */
function estimateWorksheetPages() {
  const sheet = document.getElementById('printArea');
  if (!sheet) return { student: 0, withSolutions: 0 };
  const pageHeightPx = 273 * 96 / 25.4;   // A4 297 mm minus 2 x 12 mm Rand
  const measure = (hideSolutions) => {
    const clone = sheet.cloneNode(true);
    clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    clone.removeAttribute('id');
    clone.classList.add('print-measure');
    clone.classList.toggle('hide-solutions', hideSolutions);
    document.body.appendChild(clone);
    const pages = simulatePageBreaks(clone, pageHeightPx);
    clone.remove();
    return pages;
  };
  return { student: measure(true), withSolutions: measure(false) };
}

/* Aufgabenkästen werden im Druck nicht getrennt (break-inside: avoid). Deshalb wie der Browser
   Zeile für Zeile auf Seiten verteilen: passt ein Kasten nicht mehr, beginnt eine neue Seite. */
function simulatePageBreaks(sheet, pageH) {
  const sheetTop = sheet.getBoundingClientRect().top;
  const blocks = Array.from(sheet.querySelectorAll('#wsBlocksContainer > .ws-block, .ws-blocks-grid > .ws-block'));
  if (!blocks.length) return sheet.getBoundingClientRect().height / pageH;
  const rects = blocks.map(b => b.getBoundingClientRect());
  const headerH = rects[0].top - sheetTop;
  // Kästen nebeneinander (halbe Breite) bilden eine Zeile
  const rows = [];
  rects.forEach(r => {
    const row = rows.find(x => Math.abs(x.top - r.top) < 2);
    if (row) row.h = Math.max(row.h, r.height);
    else rows.push({ top: r.top, h: r.height });
  });
  rows.sort((x, y) => x.top - y.top);
  const gap = rows.length > 1 ? Math.max(0, rows[1].top - (rows[0].top + rows[0].h)) : 0;
  let pages = 1;
  let used = headerH;
  rows.forEach(row => {
    if (used > 0 && used + row.h > pageH) { pages++; used = 0; }
    if (row.h > pageH) {            // zu großer Kasten wird doch getrennt
      pages += Math.floor(row.h / pageH);
      used = row.h % pageH;
    } else {
      used += row.h;
    }
    used += gap;
  });
  return pages - 1 + Math.min(1, used / pageH);
}

/* Gedruckte Seiten = Messwert aufgerundet (in Tests mit echten PDF-Seitenzahlen identisch) */
function formatPages(x) {
  return String(Math.max(1, Math.ceil(x)));
}

function renderGeneratedSheetInEditor(parsed, course, presetType) {
  document.getElementById('wsHeaderSubject').textContent = course ? course.name : 'Unterrichtsmaterial';
  document.getElementById('wsHeaderTitle').textContent = parsed.title || 'Arbeitsblatt';

  const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
  const totalPoints = blocks.reduce((sum, b) => sum + (Number(b.points) > 0 ? Number(b.points) : 0), 0);
  const totalMinutes = blocks.reduce((sum, b) => sum + (Number(b.minutes) > 0 ? Number(b.minutes) : 0), 0);
  document.getElementById('wsHeaderPoints').textContent =
    totalPoints > 0 ? `Punkte: ____ / ${formatPoints(totalPoints)}` : 'Punkte: ____ / ____';

  const container = document.getElementById('wsBlocksContainer');
  container.innerHTML = '';

  blocks.forEach(b => {
    const type = AI_BLOCK_TYPES.includes(b.type) ? b.type : 'sonstige';
    const lines = AI_LINE_TYPES.includes(type)
      ? Math.min(Math.max(parseInt(b.lines, 10) || 0, 0), 12)
      : 0;
    addWorksheetBlock(
      b.label || 'Aufgabe',
      sanitizeAiHtml(b.html) || '<p>Aufgabentext...</p>',
      lines,
      sanitizeAiHtml(b.solutionHtml),
      { points: Number(b.points) || 0, type, minutes: Number(b.minutes) || 0, figure: normalizeAiFigure(b.figure) || brokenAiFigure(b.figure) }
    );
  });

  refreshFigureWarnings(container);
  setPointsVisible(AI_POINT_PRESETS.includes(presetType));
  return { totalPoints, totalMinutes };
}

/* ---------- Punkte / Notenfeld ein- und ausblenden ---------- */

function setPointsVisible(on) {
  showPoints = !!on;
  const sheet = document.getElementById('printArea');
  if (sheet) sheet.classList.toggle('hide-points', !showPoints);
  const btn = document.getElementById('togglePointsBtn');
  if (btn) {
    btn.textContent = showPoints ? '🔢 Punkte & Note: Sichtbar' : '🔢 Punkte & Note: Ausgeblendet';
    btn.className = showPoints ? 'btn btn-xs btn-success' : 'btn btn-xs';
  }
}

function togglePointsView() {
  setPointsVisible(!showPoints);
}

/* Summe der Aufgabenpunkte in die Kopfzeile übernehmen */
function recalcWorksheetPoints() {
  let sum = 0;
  document.querySelectorAll('#wsBlocksContainer .ws-points').forEach(el => {
    const n = parseFloat(el.textContent.replace(',', '.'));
    if (n > 0) sum += n;
  });
  const header = document.getElementById('wsHeaderPoints');
  if (header && sum > 0) header.textContent = `Punkte: ____ / ${formatPoints(sum)}`;
}

/* Wer eine Punktzahl an einer Aufgabe ändert, bekommt die Summe automatisch aktualisiert */
document.addEventListener('keyup', () => {
  const node = window.getSelection && window.getSelection().anchorNode;
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  if (el && el.closest && el.closest('#wsBlocksContainer .ws-points')) recalcWorksheetPoints();
});

function copySmartPromptFallback() {
  const { systemInstruction, contextText } = buildAiPromptPayload();
  const combined = `${systemInstruction}\n\n${contextText}`;
  navigator.clipboard.writeText(combined).then(() => {
    showToast('Kompletter Didaktik-Prompt inkl. Stundenkontext kopiert!');
  });
}

function createBlankWorksheet() {
  const container = document.getElementById('wsBlocksContainer');
  container.innerHTML = '';
  addWorksheetBlock('Aufgabe 1', '<p>Klicke hier hinein, um den Text direkt zu bearbeiten...</p>', 0, 'Lösungshinweis...', { type: 'info' });
  addWorksheetBlock('Aufgabe 2', '<p>Beantworte die folgenden Fragen in ganzen Sätzen:</p>', 4, 'Musterlösung...', { type: 'freitext' });
}

function addWorksheetBlock(label = 'Neue Aufgabe', innerHtml = '<p>Aufgabenstellung hier eingeben...</p>', lineCount = 2, solutionHtml = 'Musterlösung hier eingeben...', opts = {}) {
  const container = document.getElementById('wsBlocksContainer');
  const block = document.createElement('div');
  block.className = 'ws-block';
  block.style.minHeight = '110px';
  if (opts.type) block.dataset.type = opts.type;
  if (/★/.test(label)) block.classList.add('ws-star');

  let linesHtml = '';
  if (lineCount > 0) {
    linesHtml = `<div class="writing-lines-wrap">${'<div class="writing-line"></div>'.repeat(lineCount)}</div>`;
  }

  const typeLabel = AI_BLOCK_TYPE_LABELS[opts.type] || 'Aufgabe';
  const pointsHtml = opts.points > 0
    ? `<span class="ws-points ws-points-tag">${formatPoints(opts.points)} P.</span>`
    : '';
  // Die Überschrift steht im druckbaren Bereich. Die Leiste oben (no-print) zeigt nur den Aufgabentyp.
  const headHtml = `<div class="ws-task-head"><strong>${escapeHtml(label)}</strong>${pointsHtml}</div>`;

  block.innerHTML = `
    <div class="ws-block-controls no-print">
      <span contenteditable="true" style="font-weight:700; color:#334155;">${escapeHtml(typeLabel)}${opts.minutes > 0 ? ` · ca. ${opts.minutes} Min.` : ''}</span>
      <div style="display:flex; gap:4px; flex-wrap:wrap;">
        <button type="button" class="btn btn-xs" onclick="resizeWsBlock(this, 36)" title="Aufgabenfeld vergrößern">+ Höher</button>
        <button type="button" class="btn btn-xs" onclick="resizeWsBlock(this, -36)" title="Aufgabenfeld verkleinern">- Kompakter</button>
        <button type="button" class="btn btn-xs" onclick="addLineToBlock(this)" title="Schreiblinie hinzufügen">+ Linie</button>
        <button type="button" class="btn btn-xs" onclick="toggleBlockHalfWidth(this)" title="Zwischen voller und halber Breite wechseln">↔ Breite</button>
        <button type="button" class="btn btn-xs" onclick="moveWsBlock(this, -1)">▲</button>
        <button type="button" class="btn btn-xs" onclick="moveWsBlock(this, 1)">▼</button>
        <button type="button" class="btn btn-danger btn-xs" onclick="this.closest('.ws-block').remove()">✕</button>
      </div>
    </div>
    <div class="ws-block-body" contenteditable="true">${headHtml}${innerHtml}${linesHtml}</div>
    <div class="ws-solution-box" contenteditable="true"><strong>Lösung / Erwartung:</strong> ${solutionHtml}</div>
  `;
  if (opts.figure) {
    const body = block.querySelector('.ws-block-body');
    body.insertBefore(createFigureElement(opts.figure), body.querySelector('.writing-lines-wrap'));
  }
  container.appendChild(block);
}

/* Beispieldaten für eine von Hand eingefügte Grafik; anpassen über „Bearbeiten" */
const FIGURE_TEMPLATES = {
  coordinates: { xMin: -5, xMax: 5, yMin: -4, yMax: 6, xStep: 1, yStep: 1, functions: [{ expr: '0.5*x^2 - 2', label: 'f' }], points: [] },
  chart: { type: 'bar', title: 'Titel', categories: ['A', 'B', 'C'], series: [{ name: 'Reihe 1', values: [3, 5, 2] }], unit: '', yLabel: '', showValues: true },
  climate: { station: 'Berlin', elevation: 34, location: 'Deutschland, 52° N', temperature: [0.6, 1.4, 4.8, 9.6, 14.3, 17.7, 19.7, 19.3, 15.1, 10.1, 5.2, 1.6], precipitation: [42, 33, 40, 31, 53, 58, 59, 59, 42, 35, 39, 50] },
  timeline: { start: 1900, end: 2000, events: [{ year: 1914, label: 'Ereignis A' }, { year: 1949, label: 'Ereignis B' }], periods: [] },
  diagram: { layout: 'top-down', nodes: [{ id: 'a', label: 'Oben', emphasis: true }, { id: 'b', label: 'Links' }, { id: 'c', label: 'Rechts' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] },
  numberline: { min: 0, max: 10, step: 1, marks: [{ value: 3, label: 'A', blank: false }] }
};

function insertFigureTemplate(kind) {
  if (!kind || !FIGURE_TEMPLATES[kind]) return;
  const sel = window.getSelection();
  const anchorEl = sel && sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  let body = anchorEl && anchorEl.closest ? anchorEl.closest('#wsBlocksContainer .ws-block-body') : null;
  if (!body) {
    const bodies = document.querySelectorAll('#wsBlocksContainer .ws-block-body');
    body = bodies[bodies.length - 1];
  }
  if (!body) return showToast('Bitte zuerst einen Aufgabenkasten anlegen.');
  const fig = { kind, size: 'medium', caption: '', spec: JSON.parse(JSON.stringify(FIGURE_TEMPLATES[kind])) };
  const el = createFigureElement(fig);
  body.insertBefore(el, body.querySelector('.writing-lines-wrap'));
  refreshFigureWarnings(body);
  openFigureEditor(el.querySelector('.ws-figure-tools button'));
}

function resizeWsBlock(btn, deltaPx) {
  const block = btn.closest('.ws-block');
  const current = parseInt(block.style.minHeight || block.offsetHeight || 110, 10);
  const next = Math.max(70, current + deltaPx);
  block.style.minHeight = next + 'px';
}

function addLineToBlock(btn) {
  const body = btn.closest('.ws-block').querySelector('.ws-block-body');
  let wrap = body.querySelector('.writing-lines-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'writing-lines-wrap';
    body.appendChild(wrap);
  }
  const line = document.createElement('div');
  line.className = 'writing-line';
  wrap.appendChild(line);
}

function toggleBlockHalfWidth(btn) {
  btn.closest('.ws-block').classList.toggle('half-width');
}

function moveWsBlock(btn, dir) {
  const block = btn.closest('.ws-block');
  const parent = block.parentElement;
  if (dir === -1 && block.previousElementSibling) parent.insertBefore(block, block.previousElementSibling);
  if (dir === 1 && block.nextElementSibling) parent.insertBefore(block.nextElementSibling, block);
}

function execEditorCmd(cmd) {
  document.execCommand(cmd, false, null);
}

function insertWritingLines(count) {
  const html = `<div class="writing-lines-wrap">${'<div class="writing-line"></div>'.repeat(count)}</div><p><br></p>`;
  insertHtmlAtCursorOrLastBlock(html);
}

function insertGridBox() {
  const html = `<div class="grid-box-area"></div><p><br></p>`;
  insertHtmlAtCursorOrLastBlock(html);
}

function insertBlankInline() {
  insertHtmlAtCursorOrLastBlock(`<span class="blank-inline">&nbsp;</span>`);
}

function insertHtmlAtCursorOrLastBlock(html) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && document.getElementById('wsBlocksContainer').contains(sel.anchorNode)) {
    document.execCommand('insertHTML', false, html);
  } else {
    const blocks = document.querySelectorAll('#wsBlocksContainer .ws-block-body');
    if (blocks.length > 0) {
      blocks[blocks.length - 1].insertAdjacentHTML('beforeend', html);
    }
  }
}

function toggleSolutionsView() {
  showSolutions = !showSolutions;
  const sheet = document.getElementById('printArea');
  const btn = document.getElementById('toggleSolBtn');
  sheet.classList.toggle('hide-solutions', !showSolutions);
  btn.textContent = showSolutions ? '👁️ Lösungen: Sichtbar' : '🙈 Lösungen: Ausgeblendet (Schülerdruck)';
  btn.className = showSolutions ? 'btn btn-xs btn-success' : 'btn btn-xs';
}

async function differentiateCurrentSheet() {
  const currentText = document.getElementById('wsBlocksContainer').innerText.slice(0, 3000);
  document.getElementById('aiCustomPrompt').value =
    `Erstelle eine sprachlich entlastete, differenzierte Version (Niveau B mit Hilfestellungen/Wortbank) des folgenden Arbeitsblatts:\n${currentText}`;
  await runAiGeneration();
}

function saveWorksheetToLesson() {
  const courseId = document.getElementById('aiCourseSelect').value;
  const title = document.getElementById('wsHeaderTitle').textContent.trim() || 'KI-Arbeitsblatt';
  const htmlSnapshot = document.getElementById('printArea').innerHTML;
  const plainSummary = document.getElementById('wsBlocksContainer').innerText.replace(/\s+/g, ' ').trim().slice(0, 600);

  let targetLesson = activeAiLessonId ? state.lessons.find(l => l.id === activeAiLessonId) : null;
  if (!targetLesson) {
    const courseLessons = state.lessons.filter(l => l.courseId === courseId).sort((a, b) => b.date.localeCompare(a.date));
    targetLesson = courseLessons[0];
  }
  if (!targetLesson) {
    targetLesson = {
      id: uid('les'),
      courseId,
      date: toISODate(new Date()),
      slot: '',
      topic: title,
      status: 'planned',
      tags: '#KIMaterial',
      bookInfo: '',
      cloudLink: '',
      content: '',
      handover: '',
      reflection: '',
      checklist: [],
      attachments: [],
      generatedMaterials: [],
      participationMode: 'symbols',
      participation: {}
    };
    state.lessons.push(targetLesson);
  }

  if (!targetLesson.generatedMaterials) targetLesson.generatedMaterials = [];
  targetLesson.generatedMaterials.push({
    id: uid('mat'),
    title,
    createdAt: toISODate(new Date()),
    summary: plainSummary,
    html: compactWorksheetHtml(htmlSnapshot)
  });

  commitChange(true);
  renderPlanner();
  showToast(`„${title}“ an Stunde (${formatGermanDate(targetLesson.date)}) & ins KI-Gedächtnis gespeichert!`);
}

function loadSavedMaterialIntoEditor(matIdx) {
  const mat = editingLessonDraft.generatedMaterials[matIdx];
  if (!mat) return;
  const cId = editingLessonDraft.courseId;
  const lId = editingLessonDraft.id;
  closeModal('lessonModal');
  openAiAssistantModal(cId, lId);
  const sheet = document.getElementById('printArea');
  sheet.innerHTML = mat.html;
  rerenderAllFigures(sheet);
  refreshFigureWarnings(sheet);
  setWorksheetColor(sheet.classList.contains('ws-color'));
  showToast(`„${mat.title}“ im Editor geöffnet.`);
}

function createAssessmentFromWorksheet() {
  const courseId = document.getElementById('aiCourseSelect').value;
  const course = state.courses.find(c => c.id === courseId);
  if (!course) return;
  const title = document.getElementById('wsHeaderTitle').textContent.trim() || 'Test / Klassenarbeit';
  recalcWorksheetPoints();
  const ptsText = document.getElementById('wsHeaderPoints').textContent;
  const maxMatch = ptsText.match(/\/\s*(\d+(?:[.,]\d+)?)/);
  const maxPts = maxMatch ? parseFloat(maxMatch[1].replace(',', '.')) : 20;

  const targetCat = course.categories[0];
  course.assessments.push({
    id: uid('ass'),
    title,
    categoryId: targetCat.id,
    weight: 1,
    date: toISODate(new Date()),
    mode: 'points',
    maxPoints: maxPts
  });

  state.activeCourseId = course.id;
  commitChange(true);
  renderGrades();
  showToast(`Bewertungsspalte „${title}“ (max. ${maxPts} Pkt.) im Notenrechner angelegt!`);
}

function exportWorksheetDoc() {
  const title = document.getElementById('wsHeaderTitle').textContent.trim() || 'Arbeitsblatt';
  const content = document.getElementById('printArea').innerHTML;
  downloadWorksheetDoc(title, content, showPoints, showSolutions);
}

function downloadWorksheetDoc(title, content, withPoints, withSolutions) {
  const docHtml = `
    <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>${escapeHtml(title)}</title>
    <style>body{font-family:Arial,sans-serif;} .ws-block{border:1px solid #333; padding:10px; margin-bottom:12px;} .ws-block-controls{display:none;} .no-print{display:none;} .writing-line{border-bottom:1px solid #333; height:24px;}${withPoints ? '' : ' .ws-points{display:none;}'}${withSolutions ? '' : ' .ws-solution-box{display:none;}'}</style>
    </head><body>${content}</body></html>
  `;
  const blob = new Blob(['\ufeff', docHtml], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.replace(/[^a-z0-9äöüß_-]/gi, '_')}.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

/* =========================================================
   SYNC MODAL, BACKUPS & HELPERS
   ========================================================= */
function openSyncModal() {
  updateCloudModalUI();
  renderSnapshotsList();
  openModal('syncModal');
}

function exportJSONBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'notenmanager_komplett_backup.json';
  a.click();
  URL.revokeObjectURL(url);
}

function importJSONBackup(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const imported = JSON.parse(e.target.result);
      if (!imported || !Array.isArray(imported.courses)) throw new Error();
      state = { ...state, ...imported };
      ensureStateCollections();
      commitChange(true);
      renderAll();
      closeModal('syncModal');
      showToast('Backup geladen & synchronisiert.');
    } catch (err) {
      showToast('Ungültige Backup-Datei.');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

function renderSnapshotsList() {
  const container = document.getElementById('snapshotsList');
  let snaps = [];
  try { snaps = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]'); } catch (e) {}
  if (snaps.length === 0) {
    container.innerHTML = '<p class="hint">Noch keine lokalen Wiederherstellungspunkte vorhanden.</p>';
    return;
  }
  container.innerHTML = snaps.map((s, idx) => `
    <div class="snapshot-item">
      <span>🕒 ${escapeHtml(s.label)}</span>
      <button class="btn btn-sm" onclick="restoreSnapshot(${idx})">Wiederherstellen</button>
    </div>
  `).join('');
}

function restoreSnapshot(index) {
  if (!confirm('Diesen Wiederherstellungspunkt laden?')) return;
  try {
    const snaps = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]');
    if (snaps[index]) {
      state = JSON.parse(snaps[index].data);
      ensureStateCollections();
      commitChange(true);
      renderAll();
      closeModal('syncModal');
      showToast('Wiederherstellungspunkt aktiv.');
    }
  } catch (e) {}
}

function exportCourseCSV() {
  const course = getActiveCourse();
  const orderedAss = [];
  course.categories.forEach(cat => {
    course.assessments.filter(a => a.categoryId === cat.id).forEach(a => orderedAss.push(a));
  });

  const headers = [
    'Name', 'Stammklasse',
    ...orderedAss.map(a => `${a.title} (Gew. ${a.weight}x)`),
    ...course.categories.map(c => `Schnitt ${c.name} (${c.weight}%)`),
    'Gesamtnote'
  ];

  const rows = course.students.map(stu => {
    const res = computeStudentResults(course, stu);
    return [
      stu.name, stu.subClass || '',
      ...orderedAss.map(a => stu.grades[a.id] || ''),
      ...course.categories.map(c => formatGrade(res.catAverages[c.id], course.scale)),
      formatGrade(res.total, course.scale)
    ];
  });

  const csvContent = '\uFEFF' + [headers, ...rows]
    .map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${course.name.replace(/[^a-z0-9äöüß_-]/gi, '_')}_Noten.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3000);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

loadLocalState();
renderAll();
initSupabase();
