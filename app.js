import { firebaseConfig, vapidKey } from './config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, onSnapshot,
  collection, query, orderBy, limit, serverTimestamp, Timestamp, arrayUnion, deleteField,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { getMessaging, getToken, isSupported } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js';

/* ------------------------------------------------------------------ */
/* Constantes                                                          */
/* ------------------------------------------------------------------ */
const ITEMS = [
  { key: 'toallas', name: 'Toallas', the: 'las toallas', def: 12 },
  { key: 'sabanas', name: 'Sábanas', the: 'las sábanas', def: 21 },
];
const DEFAULT_HOUR = 20;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LS_CODE = 'cambiadas.code';
const DAY = 86400000;

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const state = {
  uid: null,
  code: null,
  house: null,
  history: [],
  view: 'loading', // loading | welcome | create | join | who | main | setup
  error: '',
  unsub: [],
};

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
const col = (c) => (c === 1 ? 1 : 0); // solo 0 o 1: evita inyectar HTML vía el color
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Brussels';
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);
const fmtDate = (d) => d.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtShort = (d) => d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
const toDateInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromDateInput = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const prettyCode = (c) => c.match(/.{1,4}/g).join('-');
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function relDay(d) {
  const n = daysBetween(d, new Date());
  if (n === 0) return 'hoy';
  if (n === 1) return 'ayer';
  if (n < 7) return `hace ${n} días`;
  return fmtShort(d);
}

let toastTimer;
function toast(msg, action) {
  clearTimeout(toastTimer);
  $toast.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-toast>${esc(action.label)}</button>` : ''}`;
  $toast.hidden = false;
  if (action) $toast.querySelector('[data-toast]').onclick = () => { $toast.hidden = true; action.run(); };
  toastTimer = setTimeout(() => { $toast.hidden = true; }, action ? 7000 : 3500);
}

/* ------------------------------------------------------------------ */
/* Firebase                                                            */
/* ------------------------------------------------------------------ */
const configured = !Object.values(firebaseConfig).some((v) => String(v).includes('PEGAR')) && !vapidKey.includes('PEGAR');
let fb = null;
let swReg = null;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((r) => { swReg = r; }).catch(() => {});
}

const houseRef = () => doc(fb.db, 'households', state.code);
const me = () => state.house?.members?.[state.uid];
const members = () => Object.entries(state.house?.members || {}).map(([uid, m]) => ({ uid, ...m }));

function boot() {
  if (!configured) { state.view = 'setup'; render(); return; }
  const app = initializeApp(firebaseConfig);
  fb = { auth: getAuth(app), db: getFirestore(app), app };

  const urlCode = normCode(new URLSearchParams(location.search).get('h'));
  const saved = localStorage.getItem(LS_CODE);
  state.prefill = urlCode.length === 12 ? urlCode : '';

  onAuthStateChanged(fb.auth, (user) => {
    if (!user) { signInAnonymously(fb.auth).catch((e) => fatal(e)); return; }
    state.uid = user.uid;
    if (saved) open(saved);
    else if (state.prefill) open(state.prefill);
    else { state.view = 'welcome'; render(); }
  });
}

function fatal(e) {
  console.error(e);
  $app.innerHTML = `<div class="hero"><h1>Algo falló</h1><p>${esc(e.code || e.message)}</p><button class="btn" onclick="location.reload()">Reintentar</button></div>`;
}

function open(code) {
  state.code = code;
  localStorage.setItem(LS_CODE, code);
  // Deja el código en la URL: así "Añadir a pantalla de inicio" conserva el hogar.
  history.replaceState(null, '', `${location.pathname}?h=${code}`);
  state.unsub.forEach((u) => u());
  state.unsub = [];
  state.historyOn = null;
  state.view = 'loading';
  render();

  state.unsub.push(onSnapshot(houseRef(), (snap) => {
    if (!snap.exists()) {
      localStorage.removeItem(LS_CODE);
      history.replaceState(null, '', location.pathname);
      state.code = null; state.house = null;
      state.view = 'welcome'; state.error = 'No encontré ese hogar.';
      render(); return;
    }
    state.house = snap.data();
    const m = me();
    if (!m) { if (state.view !== 'who') { state.view = 'who'; render(); } return; }
    if (state.view !== 'main') { state.view = 'main'; afterEnter(); }
    render();
  }, (e) => {
    if (e.code !== 'permission-denied') return fatal(e);
    localStorage.removeItem(LS_CODE);
    history.replaceState(null, '', location.pathname);
    state.code = null; state.house = null;
    state.view = 'welcome';
    state.error = 'Este hogar ya tiene sus dos personas. Si cambiaste de teléfono, pide a la otra persona que te quite en Ajustes y vuelve a unirte.';
    render();
  }));
}

function listenHistory() {
  if (state.historyOn === state.code) return; // evita listeners duplicados
  state.historyOn = state.code;
  const hq = query(collection(fb.db, 'households', state.code, 'history'), orderBy('at', 'desc'), limit(10));
  state.unsub.push(onSnapshot(hq, (snap) => {
    state.history = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (state.view === 'main') render();
    if ($sheet.dataset.open === 'history') openHistory();
  }, (e) => console.warn(e)));
}

function afterEnter() {
  listenHistory();
  const m = me();
  if (m && m.tz !== tz()) updateDoc(houseRef(), { [`members.${state.uid}.tz`]: tz() });
  if ('Notification' in window && Notification.permission === 'granted') saveToken().catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Acciones                                                            */
/* ------------------------------------------------------------------ */
async function createHouse(name) {
  const code = newCode();
  const now = Timestamp.now();
  const items = {};
  for (const it of ITEMS) items[it.key] = { interval: it.def, last: now, by: state.uid, byName: name };
  await setDoc(doc(fb.db, 'households', code), {
    createdAt: serverTimestamp(),
    items,
    members: { [state.uid]: { name, color: 0, hour: DEFAULT_HOUR, tz: tz(), tokens: [], notified: {} } },
  });
  open(code);
}

async function joinHouse(code) {
  let snap;
  try { snap = await getDoc(doc(fb.db, 'households', code)); }
  catch (e) { if (e.code === 'permission-denied') throw new Error('Este hogar ya tiene sus dos personas.'); throw e; }
  if (!snap.exists()) throw new Error('No existe un hogar con ese código.');
  open(code);
}

async function claim(oldUid, name) {
  const list = members();
  const old = oldUid ? state.house.members[oldUid] : null;
  const used = new Set(list.map((m) => m.color));
  const data = old
    ? { ...old, tokens: [], tz: tz() }
    : { name, color: used.has(0) ? 1 : 0, hour: DEFAULT_HOUR, tz: tz(), tokens: [], notified: {} };
  const upd = { [`members.${state.uid}`]: data };
  if (oldUid && oldUid !== state.uid) upd[`members.${oldUid}`] = deleteField();
  await updateDoc(houseRef(), upd);
}

async function markChanged(key, date = new Date()) {
  const m = me();
  const prev = { ...state.house.items[key] };
  const at = Timestamp.fromDate(date);
  await updateDoc(houseRef(), {
    [`items.${key}.last`]: at,
    [`items.${key}.by`]: state.uid,
    [`items.${key}.byName`]: m.name,
  });
  const h = await addDoc(collection(fb.db, 'households', state.code, 'history'), {
    item: key, at, by: state.uid, byName: m.name, color: col(m.color), createdAt: serverTimestamp(),
  });
  const it = ITEMS.find((i) => i.key === key);
  toast(`${it.name}: marcadas como cambiadas`, {
    label: 'Deshacer',
    run: async () => {
      await updateDoc(houseRef(), {
        [`items.${key}.last`]: prev.last,
        [`items.${key}.by`]: prev.by ?? null,
        [`items.${key}.byName`]: prev.byName ?? null,
      });
      await deleteDoc(h);
    },
  });
}

async function setInterval_(key, n) {
  n = Math.max(1, Math.min(120, n));
  await updateDoc(houseRef(), { [`items.${key}.interval`]: n });
}

async function updateMe(fields) {
  const upd = {};
  for (const [k, v] of Object.entries(fields)) upd[`members.${state.uid}.${k}`] = v;
  await updateDoc(houseRef(), upd);
}

async function saveToken() {
  if (!(await isSupported())) return null;
  const reg = swReg || (await navigator.serviceWorker.ready);
  fb.messaging ??= getMessaging(fb.app);
  const token = await getToken(fb.messaging, { vapidKey, serviceWorkerRegistration: reg });
  if (token && !(me()?.tokens || []).includes(token)) {
    await updateDoc(houseRef(), { [`members.${state.uid}.tokens`]: arrayUnion(token) });
  }
  return token;
}

async function enablePush() {
  if (isIOS() && !isStandalone()) {
    toast('En iPhone: primero Compartir → “Añadir a pantalla de inicio”, y abre la app desde ahí.');
    return;
  }
  if (!('Notification' in window) || !(await isSupported())) { toast('Este navegador no admite avisos.'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Permiso denegado. Actívalo en los ajustes del teléfono.'); return; }
  try {
    await saveToken();
    toast('Avisos activados ✓');
  } catch (e) {
    console.error(e);
    toast('No se pudieron activar los avisos: ' + (e.code || e.message));
  }
  render();
  if ($sheet.dataset.open === 'settings') openSettings();
}

async function testNotification() {
  const reg = swReg || (await navigator.serviceWorker.ready);
  await reg.showNotification('Changed', { body: 'Así se verán los recordatorios.', icon: 'icon-192.png', tag: 'test' });
}

/* ------------------------------------------------------------------ */
/* Vistas                                                              */
/* ------------------------------------------------------------------ */
function render() {
  const v = state.view;
  if (v === 'loading') $app.innerHTML = `<div class="loading"><span></span></div>`;
  else if (v === 'setup') $app.innerHTML = viewSetup();
  else if (v === 'welcome') $app.innerHTML = viewWelcome();
  else if (v === 'create') $app.innerHTML = viewCreate();
  else if (v === 'join') $app.innerHTML = viewJoin();
  else if (v === 'who') $app.innerHTML = viewWho();
  else if (v === 'main') $app.innerHTML = viewMain();
  $app.classList.toggle('fit', v === 'main');
}

const heroImg = `<img src="icon-192.png" alt="">`;

function viewSetup() {
  return `<div class="hero">${heroImg}<h1>Falta un paso</h1>
    <p>Pega la configuración de Firebase en <b>config.js</b> (paso 3 de la guía) y vuelve a cargar.</p></div>`;
}

function viewWelcome() {
  return `<div class="hero">${heroImg}
    <h1 class="logo">Changed</h1>
    <p>Toallas y sábanas al día, entre los dos.</p>
    <div class="stack">
      <button class="btn" data-go="create">Crear nuestro hogar</button>
      <button class="btn ghost" data-go="join">Tengo un código</button>
      <div class="err">${esc(state.error)}</div>
    </div></div>`;
}

function viewCreate() {
  return `<div class="hero">
    <button class="back" data-go="welcome">‹ Atrás</button>
    <h1>¿Cómo te llamas?</h1>
    <p>Así verá la otra persona quién cambió qué.</p>
    <form class="stack" data-form="create">
      <input class="input" name="name" maxlength="20" placeholder="Tu nombre" autocomplete="given-name" required>
      <button class="btn">Crear</button>
      <div class="err">${esc(state.error)}</div>
    </form></div>`;
}

function viewJoin() {
  return `<div class="hero">
    <button class="back" data-go="welcome">‹ Atrás</button>
    <h1>Unirse</h1>
    <p>Escribe el código que aparece en el teléfono de la otra persona (Ajustes).</p>
    <form class="stack" data-form="join">
      <input class="input code" name="code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off" value="${esc(state.prefill ? prettyCode(state.prefill) : '')}" required>
      <button class="btn">Continuar</button>
      <div class="err">${esc(state.error)}</div>
    </form></div>`;
}

function viewWho() {
  const list = members();
  return `<div class="hero">
    <h1>¿Cómo te llamas?</h1>
    <p>Vas a unirte al hogar de ${list.map((m) => `<b class="t${col(m?.color)}">${esc(m.name)}</b>`).join(' y ') || 'tu pareja'}. Solo caben dos personas.</p>
    <div class="stack">
      <form class="stack" data-form="newmember">
        <input class="input" name="name" maxlength="20" placeholder="Tu nombre" required>
        <button class="btn">Entrar</button>
      </form>
      <div class="err">${esc(state.error)}</div>
    </div></div>`;
}

function itemStatus(it) {
  const data = state.house.items[it.key] || {};
  const interval = data.interval || it.def;
  const last = data.last?.toDate?.() || new Date();
  const since = daysBetween(last, new Date());
  const remaining = interval - since;
  const next = new Date(startOfDay(last).getTime() + interval * DAY);
  return { data, interval, last, since, remaining, next, due: remaining <= 0 };
}

function viewMain() {
  const m = me();
  const pushOn = 'Notification' in window && Notification.permission === 'granted' && (m.tokens || []).length > 0;
  let banner = '';
  if (!pushOn) {
    banner = isIOS() && !isStandalone()
      ? `<div class="banner"><p>Para recibir avisos: botón Compartir → <b>Añadir a pantalla de inicio</b>, y abre la app desde ahí.</p></div>`
      : `<div class="banner"><p>Activa los avisos para que te recuerde el día que toca.</p><button data-act="push">Activar</button></div>`;
  }

  const cards = ITEMS.map((it) => {
    const s = itemStatus(it);
    let big;
    if (s.remaining > 1) big = `<b>${s.remaining}</b><span>días</span>`;
    else if (s.remaining === 1) big = `<b>1</b><span>día · mañana</span>`;
    else if (s.remaining === 0) big = `<b>Hoy</b><span>toca cambiarlas</span>`;
    else big = `<b>+${-s.remaining}</b><span>${-s.remaining === 1 ? 'día' : 'días'} de retraso</span>`;
    const pct = Math.min(100, Math.max(2, (s.since / s.interval) * 100));
    const byM = members().find((x) => x.uid === s.data.by);
    const who = s.data.byName ? ` · <span class="t${col(byM?.color)}">${esc(s.data.byName)}</span>` : '';
    const nextTxt = s.due ? '' : ` · próximo: ${fmtDate(s.next)}`;
    return `<section class="card${s.due ? ' is-due' : ''}">
      <div class="card-head"><span class="card-title">${it.name}</span><span class="card-every">cada ${s.interval} días</span></div>
      <div class="big">${big}</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <button class="meta" data-editlast="${it.key}">Cambiadas ${relDay(s.last)}${who}${nextTxt} <span class="pen">✎</span></button>
      <div class="actions">
        <button class="btn" data-mark="${it.key}">Cambiadas</button>
        <button class="link" data-date="${it.key}">Otra fecha</button>
      </div>
    </section>`;
  }).join('');

  return `<header class="top">
      <div><div class="brand">Changed</div><div class="hello">Hola, ${esc(m.name)}</div></div>
      <button class="avatar c${col(m?.color)}" data-act="settings" aria-label="Ajustes">${esc(m.name[0] || '?')}</button>
    </header>
    ${banner}
    <div class="cards">${cards}</div>
    <footer class="foot">
      <span class="lock">${lockText()}</span>
      <button data-act="history">Historial ›</button>
    </footer>`;
}

function lockText() {
  const list = members();
  const names = list.map((x) => `<span class="t${col(x?.color)}">${esc(x.name)}</span>`).join(' y ');
  return list.length >= 2 ? `🔒 Solo ${names}` : `⏳ ${names} · falta 1 persona`;
}

function openHistory() {
  const hist = state.history.length
    ? `<ul class="history">${state.history.map((h) => {
        const it = ITEMS.find((i) => i.key === h.item);
        const d = h.at?.toDate?.() || new Date();
        return `<li><button class="hrow" data-edit="${esc(h.id)}"><span class="avatar sm c${col(h?.color)}">${esc((h.byName || '?')[0])}</span>
          <span>${esc(h.byName || '—')} · ${it ? it.name.toLowerCase() : esc(h.item)}</span>
          <span class="when">${fmtDate(d)} ✎</span></button></li>`;
      }).join('')}</ul>`
    : `<div class="empty">Aún no hay cambios registrados.</div>`;
  showSheet('history', `<h2>Historial</h2><p class="hint" style="margin:-8px 6px 12px">Toca un registro para cambiar su fecha o borrarlo.</p><div class="group" style="padding:0 12px">${hist}</div>
    <button class="btn ghost" data-act="close">Cerrar</button>`);
}

function openEditEntry(id) {
  const h = state.history.find((x) => x.id === id);
  if (!h) { toast('Ese registro ya no está.'); return; }
  const it = ITEMS.find((i) => i.key === h.item);
  const d = h.at?.toDate?.() || new Date();
  const today = toDateInput(new Date());
  showSheet('edit', `<h2>Editar registro</h2>
    <div class="group">
      <div class="row"><span class="k">${it ? it.name : esc(h.item)}</span><span class="v">por ${esc(h.byName || '—')}</span></div>
      <div class="row"><label for="ed">Fecha del cambio</label><input id="ed" type="date" value="${toDateInput(d)}" max="${today}"></div>
    </div>
    <div class="stack">
      <button class="btn" data-saveentry="${esc(id)}">Guardar</button>
      <button class="btn ghost" data-delentry="${esc(id)}">Borrar este registro</button>
      <button class="link" data-act="history">Cancelar</button>
    </div>`);
}

// Tras editar o borrar, la tarjeta toma la fecha del registro más reciente que quede.
async function recomputeLast(key) {
  const snap = await getDocs(query(collection(fb.db, 'households', state.code, 'history'), orderBy('at', 'desc'), limit(50)));
  const latest = snap.docs.map((x) => x.data()).find((x) => x.item === key);
  if (!latest) return;
  await updateDoc(houseRef(), {
    [`items.${key}.last`]: latest.at,
    [`items.${key}.by`]: latest.by ?? null,
    [`items.${key}.byName`]: latest.byName ?? null,
  });
}

function applyTheme(t) {
  localStorage.setItem('changed.theme', t);
  document.documentElement.dataset.theme = t;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((el) => { el.content = dark ? '#121513' : '#F6F4EF'; el.removeAttribute('media'); });
}

/* ------------------------------------------------------------------ */
/* Hojas (bottom sheets)                                               */
/* ------------------------------------------------------------------ */
function showSheet(name, html) {
  $sheet.dataset.open = name;
  $sheet.innerHTML = `<div class="panel" role="dialog" aria-modal="true"><div class="grip"></div>${html}</div>`;
  $sheet.hidden = false;
}
function closeSheet() { $sheet.hidden = true; $sheet.dataset.open = ''; $sheet.innerHTML = ''; }
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });

function openDateSheet(key) {
  const it = ITEMS.find((i) => i.key === key);
  const today = toDateInput(new Date());
  showSheet('date', `<h2>${it.name}: ¿cuándo se cambiaron?</h2>
    <div class="group"><div class="row"><label for="d">Fecha</label>
      <input id="d" type="date" value="${today}" max="${today}"></div></div>
    <div class="stack"><button class="btn" data-savedate="${key}">Guardar</button>
    <button class="btn ghost" data-act="close">Cancelar</button></div>`);
}

function openSettings() {
  const m = me();
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === (m.hour ?? DEFAULT_HOUR) ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
  const pushOn = 'Notification' in window && Notification.permission === 'granted' && (m.tokens || []).length > 0;
  const link = `${location.origin}${location.pathname}?h=${state.code}`;
  showSheet('settings', `<h2>Ajustes</h2>
    <div class="group">
      <div class="row"><label for="nm">Mi nombre</label><input id="nm" type="text" maxlength="20" value="${esc(m.name)}"></div>
      <div class="row"><label for="hr">Hora de mis avisos</label><select id="hr">${hours}</select></div>
      <div class="row"><span class="k">Avisos</span>${pushOn
        ? `<button class="v" data-act="test">Activados · probar</button>`
        : `<button class="v" data-act="push"><b>Activar</b></button>`}</div>
    </div>
    <p class="hint">Cada persona elige su propia hora. El aviso llega el día que toca y se repite cada día hasta que alguien pulse “Cambiadas”.</p>

    <div class="group">
      ${ITEMS.map((it) => {
        const n = state.house.items[it.key]?.interval || it.def;
        return `<div class="row"><span class="k">${it.name}</span>
          <div class="stepper"><button data-step="${it.key}" data-d="-1" aria-label="Menos">−</button>
          <output>${n} días</output>
          <button data-step="${it.key}" data-d="1" aria-label="Más">+</button></div></div>`;
      }).join('')}
    </div>
    <p class="hint">Frecuencia compartida: si la cambias, cambia para los dos.</p>
    <div class="group">
      <div class="row"><span class="k">Apariencia</span><div class="seg">${[['light','Claro'],['dark','Oscuro'],['auto','Auto']].map(([k,l]) => `<button data-theme="${k}" class="${(localStorage.getItem('changed.theme') || 'auto') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    </div>
    <p class="section-title" style="margin-top:0">Hogar · solo para dos</p>
    <p class="hint" style="margin:-4px 6px 10px">${members().length >= 2 ? '<span class="ok">🔒 Hogar cerrado:</span> ya son dos, nadie más puede entrar ni ver nada, aunque tenga el código.' : '⏳ Falta 1 persona. Comparte el código solo con ella; en cuanto entre, el hogar se cierra.'}</p>

    <div class="group">
      <div class="row"><span class="k">Código del hogar</span><span class="codebox">${prettyCode(state.code)}</span></div>
      ${members().map((x) => `<div class="row"><span class="k t${col(x?.color)}">${esc(x.name)}${x.uid === state.uid ? ' (tú)' : ''}</span>${x.uid === state.uid ? '' : `<button class="v" data-remove="${esc(x.uid)}">Quitar</button>`}</div>`).join('')}
      <div class="row"><span class="k">Invitar</span><button class="v" data-share="${esc(link)}"><b>Compartir enlace</b></button></div>
    </div>
    <button class="btn ghost" data-act="close">Listo</button>`);

  $sheet.querySelector('#hr').onchange = (e) => updateMe({ hour: Number(e.target.value) });
  $sheet.querySelector('#nm').onchange = (e) => {
    const v = e.target.value.trim().slice(0, 20);
    if (v) updateMe({ name: v });
  };
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  try {
    if (t.dataset.go) { state.error = ''; state.view = t.dataset.go; render(); }
    else if (t.dataset.mark) { t.disabled = true; await markChanged(t.dataset.mark); }
    else if (t.dataset.date) openDateSheet(t.dataset.date);
    else if (t.dataset.savedate) {
      const v = $sheet.querySelector('#d').value;
      if (!v) return;
      const d = fromDateInput(v);
      if (daysBetween(new Date(), d) > 0) { toast('La fecha no puede ser futura.'); return; }
      closeSheet();
      await markChanged(t.dataset.savedate, daysBetween(d, new Date()) === 0 ? new Date() : d);
    }
    else if (t.dataset.remove) {
      if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.innerHTML = '<b>¿Seguro? Quitar</b>'; return; }
      await updateDoc(houseRef(), { [`members.${t.dataset.remove}`]: deleteField() });
      openSettings();
    }
    else if (t.dataset.step) {
      const key = t.dataset.step;
      const n = (state.house.items[key]?.interval || 1) + Number(t.dataset.d);
      await setInterval_(key, n);
      t.parentElement.querySelector('output').textContent = `${Math.max(1, Math.min(120, n))} días`;
    }
    else if (t.dataset.share) {
      const url = t.dataset.share;
      const text = `Únete a Changed. Código: ${prettyCode(state.code)}`;
      if (navigator.share) await navigator.share({ title: 'Changed', text, url }).catch(() => {});
      else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Enlace copiado'); }
    }
    else if (t.dataset.act === 'settings') openSettings();
    else if (t.dataset.act === 'close') closeSheet();
    else if (t.dataset.act === 'history') openHistory();
    else if (t.dataset.edit) openEditEntry(t.dataset.edit);
    else if (t.dataset.editlast) {
      const h = state.history.find((x) => x.item === t.dataset.editlast);
      if (h) openEditEntry(h.id); else openDateSheet(t.dataset.editlast);
    }
    else if (t.dataset.saveentry) {
      const v = $sheet.querySelector('#ed').value;
      if (!v) return;
      const d = fromDateInput(v);
      if (daysBetween(new Date(), d) > 0) { toast('La fecha no puede ser futura.'); return; }
      const h = state.history.find((x) => x.id === t.dataset.saveentry);
      await updateDoc(doc(fb.db, 'households', state.code, 'history', t.dataset.saveentry), { at: Timestamp.fromDate(d) });
      if (h) await recomputeLast(h.item);
      toast('Fecha actualizada');
      openHistory();
    }
    else if (t.dataset.delentry) {
      if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = '¿Seguro? Toca otra vez para borrar'; return; }
      const h = state.history.find((x) => x.id === t.dataset.delentry);
      await deleteDoc(doc(fb.db, 'households', state.code, 'history', t.dataset.delentry));
      if (h) await recomputeLast(h.item);
      toast('Registro borrado');
      openHistory();
    }
    else if (t.dataset.theme) { applyTheme(t.dataset.theme); openSettings(); }
    else if (t.dataset.act === 'push') await enablePush();
    else if (t.dataset.act === 'test') await testNotification();
  } catch (err) {
    console.error(err);
    toast('Error: ' + (err.code || err.message));
    t.disabled = false;
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('button');
  btn.disabled = true;
  state.error = '';
  try {
    if (f.dataset.form === 'create') await createHouse(f.name.value.trim().slice(0, 20));
    else if (f.dataset.form === 'join') {
      const code = normCode(f.code.value);
      if (code.length !== 12) throw new Error('El código tiene 12 caracteres.');
      await joinHouse(code);
    } else if (f.dataset.form === 'newmember') await claim(null, f.name.value.trim().slice(0, 20));
  } catch (err) {
    console.error(err);
    state.error = err.code === 'permission-denied' ? 'Código no válido.' : (err.message || String(err));
    btn.disabled = false;
    render();
  }
});

// Recalcular "días" al volver a la app (p. ej. al día siguiente).
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.view === 'main') render(); });

applyTheme(localStorage.getItem("changed.theme") || "auto");
boot();
