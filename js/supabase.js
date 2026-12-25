// js/supabase.js — Local data layer (offline)
// ===== วันที่ตามเวลาเครื่อง (เวลาไทย) — แทน toISOString() ที่เป็นเวลาสากล UTC (ช้ากว่าไทย 7 ชม. ทำให้วันที่เลื่อน 1 วัน) =====
if (!Date.prototype.vfDay) {
  Object.defineProperty(Date.prototype, 'vfDay', { value: function () {
    return `${this.getFullYear()}-${String(this.getMonth() + 1).padStart(2, '0')}-${String(this.getDate()).padStart(2, '0')}`;
  } });
}

//
// เดิมไฟล์นี้เชื่อมต่อ Supabase ออนไลน์ แต่ในสภาพแวดล้อมที่ไม่มีเน็ต
// (หรือยังไม่ได้ตั้งค่า Supabase) เราใช้ data layer ในเครื่องที่เก็บข้อมูล
// ลง localStorage และเลียนแบบ query builder ของ supabase-js ให้โค้ดเดิม
// ใช้งานได้โดยไม่ต้องแก้ไฟล์อื่น  (.from().select()/.insert()/.update()/
// .delete()/.eq()/.gte()/.lte()/.order()/.limit()/.single()/.not() + storage)
//
// อยากต่อ Supabase จริง: ดู README — แทนที่บล็อก LOCAL DB ด้านล่างด้วย
//   const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ============================================================
//  LOCAL DB (localStorage-backed mock of the Supabase client)
// ============================================================
const VF_PREFIX = 'vf_v1_';

const Store = {
  get(table) {
    try { return JSON.parse(localStorage.getItem(VF_PREFIX + table)) || []; }
    catch { return []; }
  },
  set(table, rows) {
    localStorage.setItem(VF_PREFIX + table, JSON.stringify(rows));
  }
};

function vfUuid() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    ('id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
}

const OPS = {
  eq:  (a, b) => a == b,
  neq: (a, b) => a != b,
  gt:  (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt:  (a, b) => a < b,
  lte: (a, b) => a <= b,
};

class Query {
  constructor(table) {
    this.table = table;
    this._op = 'select';
    this._payload = null;
    this._filters = [];
    this._order = null;
    this._limit = null;
    this._single = false;
    this._count = null;
    this._head = false;
  }
  select(_cols = '*', opts = {}) {
    if (opts.count) this._count = opts.count;
    if (opts.head) this._head = true;
    return this;
  }
  insert(payload) { this._op = 'insert'; this._payload = payload; return this; }
  update(payload) { this._op = 'update'; this._payload = payload; return this; }
  delete() { this._op = 'delete'; return this; }

  eq(c, v)  { this._filters.push(['eq', c, v]);  return this; }
  neq(c, v) { this._filters.push(['neq', c, v]); return this; }
  gt(c, v)  { this._filters.push(['gt', c, v]);  return this; }
  gte(c, v) { this._filters.push(['gte', c, v]); return this; }
  lt(c, v)  { this._filters.push(['lt', c, v]);  return this; }
  lte(c, v) { this._filters.push(['lte', c, v]); return this; }
  // .not('col','is',null)  -> keep rows where col is not null
  not(c, op, v) {
    if (op === 'is' && v === null) this._filters.push(['notnull', c, null]);
    return this;
  }
  is(c, v) {
    if (v === null) this._filters.push(['isnull', c, null]);
    return this;
  }
  order(c, opts = {}) { this._order = { col: c, asc: opts.ascending !== false }; return this; }
  limit(n) { this._limit = n; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }

  _match(row) {
    return this._filters.every(([op, c, v]) => {
      if (op === 'notnull') return row[c] !== null && row[c] !== undefined;
      if (op === 'isnull')  return row[c] === null || row[c] === undefined;
      return OPS[op](row[c], v);
    });
  }

  _run() {
    const rows = Store.get(this.table);

    if (this._op === 'insert') {
      const now = new Date().toISOString();
      const items = (Array.isArray(this._payload) ? this._payload : [this._payload])
        .map(p => ({ id: vfUuid(), created_at: now, ...p }));
      Store.set(this.table, rows.concat(items));
      return { data: items, error: null };
    }

    if (this._op === 'update') {
      const now = new Date().toISOString();
      const updated = [];
      rows.forEach(r => {
        if (this._match(r)) { Object.assign(r, this._payload, { updated_at: now }); updated.push(r); }
      });
      Store.set(this.table, rows);
      return { data: updated, error: null };
    }

    if (this._op === 'delete') {
      const kept = rows.filter(r => !this._match(r));
      Store.set(this.table, kept);
      return { data: null, error: null };
    }

    // select
    let result = rows.filter(r => this._match(r));
    if (this._order) {
      const { col, asc } = this._order;
      result = result.slice().sort((a, b) => {
        const x = a[col], y = b[col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x > y ? 1 : -1) * (asc ? 1 : -1);
      });
    }
    if (this._limit != null) result = result.slice(0, this._limit);

    if (this._head && this._count) return { data: null, count: result.length, error: null };
    if (this._single) return { data: result[0] || null, error: null };
    return { data: result, count: this._count ? result.length : null, error: null };
  }

  // make the builder awaitable
  then(resolve) {
    try { resolve(this._run()); }
    catch (e) { resolve({ data: null, error: e }); }
  }
}

// Storage mock — keeps uploaded images as data URLs in localStorage
const StorageBucket = (bucket) => ({
  async upload(path, file) {
    const dataUrl = await new Promise((res) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result);
      reader.onerror = () => res('');
      reader.readAsDataURL(file);
    });
    const map = Store.get('_storage_' + bucket);
    const existing = map.find(m => m.path === path);
    if (existing) existing.url = dataUrl; else map.push({ path, url: dataUrl });
    Store.set('_storage_' + bucket, map);
    return { data: { path }, error: null };
  },
  getPublicUrl(path) {
    const map = Store.get('_storage_' + bucket);
    const hit = map.find(m => m.path === path);
    return { data: { publicUrl: hit ? hit.url : '' } };
  }
});

// Local (offline) client — the localStorage-backed mock above
const localDb = {
  from: (table) => new Query(table),
  storage: { from: (bucket) => StorageBucket(bucket) }
};

// ============================================================
//  Choose backend: Supabase cloud if configured, else local
//  Configure in js/config.js (window.VF_CONFIG). Falls back to
//  offline localStorage when no config or supabase-js isn't loaded.
// ============================================================
const VF_CFG = (typeof window !== 'undefined' && window.VF_CONFIG) || {};
const VF_USE_CLOUD = !!(VF_CFG.SUPABASE_URL && VF_CFG.SUPABASE_ANON_KEY &&
  typeof window !== 'undefined' && window.supabase && window.supabase.createClient);

const db = VF_USE_CLOUD
  ? window.supabase.createClient(VF_CFG.SUPABASE_URL, VF_CFG.SUPABASE_ANON_KEY)
  : localDb;

// Small badge so it's obvious which mode is live (helps debugging)
if (typeof console !== 'undefined') {
  console.info(`[VegFarm] data backend: ${VF_USE_CLOUD ? 'Supabase cloud ☁️' : 'local (offline) 💾'}`);
}

// ============================================================
//  Auth (เฉพาะโหมดคลาวด์) — โหมดออฟไลน์ข้ามล็อกอิน
// ============================================================
async function vfHasSession() {
  if (!VF_USE_CLOUD) return true;            // ออฟไลน์: ไม่ต้องล็อกอิน
  try { const { data } = await db.auth.getSession(); return !!(data && data.session); }
  catch (e) { return false; }
}

async function vfSignIn() {
  let email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  errEl.textContent = '';
  if (!email || !password) { errEl.textContent = 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน'; return; }
  // ล็อกอินด้วยชื่อ: ถ้าไม่ใช่อีเมล (ไม่มี @) เติมโดเมนให้อัตโนมัติ
  if (!email.includes('@')) email = email.toLowerCase() + '@vegfarm.local';
  const btn = document.getElementById('login-btn');
  btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ...';
  const { error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
  if (error) { errEl.textContent = 'เข้าสู่ระบบไม่สำเร็จ — ตรวจชื่อผู้ใช้/รหัสผ่าน'; return; }
  document.getElementById('login-screen').style.display = 'none';
  if (typeof vfStartApp === 'function') vfStartApp();
}

async function vfSignOut() {
  try { if (VF_USE_CLOUD && db.auth) await db.auth.signOut(); } catch (e) {}
  location.reload();
}

// ============================================================
//  Backup / Restore — export & import all data as one JSON file
// ============================================================
const VF_TABLES = [
  'plots', 'seed_batches', 'plot_cycles', 'problems', 'todos',
  'calendar_activities', 'income', 'expenses', 'personal_expenses', 'customers', 'orders',
  'weekly_batches', 'foliar_sprays', 'app_settings', 'crop_losses', '_storage_photos'
];

function exportAllData() {
  const dump = { _app: 'vegfarm', _version: 'v1', exported_at: new Date().toISOString(), data: {} };
  VF_TABLES.forEach(t => { dump.data[t] = Store.get(t); });
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vegfarm-backup-${new Date().vfDay()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  showToast('สำรองข้อมูลเป็นไฟล์แล้ว');
}

async function importAllData(file) {
  if (!file) return;
  if (!(await vfConfirm('การกู้คืนจะเขียนทับข้อมูลปัจจุบันทั้งหมด ดำเนินการต่อหรือไม่?', { okLabel: 'กู้คืน', danger: false, icon: '⬆️' }))) return;
  try {
    const dump = JSON.parse(await file.text());
    if (!dump || dump._app !== 'vegfarm' || !dump.data) throw new Error('ไม่ใช่ไฟล์สำรองของ VegFarm');
    Object.entries(dump.data).forEach(([t, rows]) => Store.set(t, rows));
    localStorage.setItem(VF_PREFIX + 'seeded', '1');
    showToast('กู้คืนข้อมูลสำเร็จ — กำลังโหลดใหม่');
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    showToast('กู้คืนไม่สำเร็จ: ' + e.message, 'error');
  }
}

// ============================================================
//  Helpers (เดิม) — declared before seeding because seed uses them
// ============================================================
function formatDateTH(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  return d.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.vfDay();
}

function getSurvivalRate(weather) {
  const rates = { hot: 70, rainy: 70, cold: 80 };
  return rates[weather] || 70;
}

// ===== กราฟ: เส้นโค้งนุ่ม (Catmull-Rom → Bezier) ใช้ทั้งหน้าแรกและการเงิน =====
function vfSmoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  return d;
}
// ตัวเลขย่อบนกราฟ: 1,500 → 1.5K
function vfShortNum(v) {
  const a = Math.abs(v);
  return (v < 0 ? '-' : '') + (a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(Math.round(a * 10) / 10));
}

// ===== ชนิดผัก (รายการเดียว ใช้ทั้งแอป) =====
const VF_VEG = {
  green_oak: 'กรีนโอ๊ค', red_oak: 'เรดโอ๊ค', finley: 'ฟินเลย์',
  cos: 'กรีนคอส', green_batavia: 'กรีนบัตตาเวีย', butterhead: 'บัตเตอร์เฮด'
};
function vfVegName(key) { return VF_VEG[key] || key || ''; }

// ===== เป้าหมายรายสัปดาห์ (แก้ได้ที่หน้าเพาะ) — ทุกตัวเลขคำนวณจากค่านี้ =====
// weeklyKg = เป้าผลผลิต/ออเดอร์ (กก./สัปดาห์) · seedsPerWeek = เป้าเพาะฟิกทุกฤดู (เผื่อเสียหายจากโรค/แมลง)
// marioSeeds = มาริโอ้เพาะฟิก/สัปดาห์ ส่วนที่เหลือเป็นของ 애플
// 2,000 เมล็ด = หน้าร้อน/ฝนเผื่อ ~29% (เกิน 20%) · หน้าหนาว (รอด 80%) เผื่อ ~77%
const VF_TARGET_DEFAULT = { weeklyKg: 90, seedsPerWeek: 2000, marioSeeds: 200, plantsPerPlot: 270, reservePlots: 1, rev: 2 };
const VF_KG_PER_PLOT = 22.5;                                   // 1 แปลง ≈ 22.5 กก. (90 กก. = 4 แปลง)
const VF_SPARE_GOAL = 20;                                      // % ที่ควรเผื่อไว้ (โรค/แมลง)
function vfCleanTarget(t) {
  const x = { ...VF_TARGET_DEFAULT, ...(t || {}) };
  // ค่าที่บันทึกก่อนเปลี่ยนเป็น 2,000 (rev < 2) → ปรับเป็น 2,000 ครั้งเดียว หลังจากนั้นใช้ค่าที่แก้เอง
  if ((+(t && t.rev) || 0) < 2) x.seedsPerWeek = VF_TARGET_DEFAULT.seedsPerWeek;
  const seeds = +x.seedsPerWeek || 0;
  return { weeklyKg: +x.weeklyKg || 90, seedsPerWeek: seeds, marioSeeds: Math.min(+x.marioSeeds || 0, seeds),
    plantsPerPlot: +x.plantsPerPlot || 270,                       // ต้นต่อแปลง (ใช้คิดต้นกล้าที่ลงแปลงไปแล้ว)
    reservePlots: Math.max(0, +(x.reservePlots ?? 1)),           // ต้นกล้าสำรองพร้อมลงแปลง (จำนวนแปลง)
    rev: 2 };
}
let vfTarget = (() => {
  try { return vfCleanTarget(JSON.parse(localStorage.getItem('vf_target') || '{}')); }
  catch (e) { return { ...VF_TARGET_DEFAULT }; }
})();
function vfSeasonKey(d = new Date()) {
  const m = d.getMonth() + 1;
  return (m >= 11 || m <= 2) ? 'cold' : (m >= 3 && m <= 5) ? 'hot' : 'rainy';
}
function vfWeeklyTargetKg() { return vfTarget.weeklyKg; }
function vfPlotsPerWeek(kg = vfTarget.weeklyKg) { return Math.max(1, Math.ceil(kg / VF_KG_PER_PLOT)); }
function vfPlantsPerKg(season) { return season === 'cold' ? 10 : 12; }
// เมล็ดขั้นต่ำที่ต้องเพาะให้ได้ตามเป้า กก. = กก. × ต้น/กก. ÷ อัตรารอด (ปัดขึ้นหลักสิบ) — ใช้ดูว่าเผื่อไว้พอไหม
function vfSeedsNeeded(kg = vfTarget.weeklyKg, season = vfSeasonKey()) {
  return Math.ceil(kg * vfPlantsPerKg(season) / (getSurvivalRate(season) / 100) / 10) * 10;
}
// กก. ที่คาดว่าจะได้จากจำนวนเมล็ด (ตามฤดู)
function vfKgFromSeeds(seeds, season = vfSeasonKey()) {
  return seeds * (getSurvivalRate(season) / 100) / vfPlantsPerKg(season);
}
// เป้าเพาะ/สัปดาห์ = ค่าฟิกที่ตั้งไว้ (ทุกฤดูเท่ากัน)
function vfSeedsPerWeek(t = vfTarget) { return t.seedsPerWeek; }
function vfSowerTargets(t = vfTarget) {
  const mario = Math.min(t.marioSeeds, t.seedsPerWeek);
  return { 'มาริโอ้': mario, '애플': t.seedsPerWeek - mario };
}
// บันทึก: เก็บในเครื่องทันที + ซิงก์ขึ้นคลาวด์ (ถ้ามีตาราง app_settings)
async function vfSaveTarget(t) {
  vfTarget = vfCleanTarget({ ...t, rev: 2 });   // ค่าที่ผู้ใช้แก้เอง — ไม่ต้องปรับเป็น 2,000
  try { localStorage.setItem('vf_target', JSON.stringify(vfTarget)); } catch (e) {}
  try {
    const { data } = await db.from('app_settings').select('id').eq('key', 'weekly_target');
    if (data && data.length) await db.from('app_settings').update({ value: vfTarget }).eq('id', data[0].id);
    else await db.from('app_settings').insert({ key: 'weekly_target', value: vfTarget });
  } catch (e) { /* ยังไม่มีตารางบนคลาวด์ — ใช้ค่าในเครื่องไปก่อน */ }
}
// โหลดค่าจากคลาวด์ (ให้ทุกเครื่องใช้เป้าเดียวกัน) — คืน true ถ้าค่าเปลี่ยน
async function vfLoadTargetCloud() {
  try {
    const { data, error } = await db.from('app_settings').select('value').eq('key', 'weekly_target');
    if (error || !data || !data.length || !data[0].value) return false;
    const v = typeof data[0].value === 'string' ? JSON.parse(data[0].value) : data[0].value;
    const next = vfCleanTarget(v);
    if (JSON.stringify(next) === JSON.stringify(vfTarget)) return false;
    vfTarget = next;
    try { localStorage.setItem('vf_target', JSON.stringify(vfTarget)); } catch (e) {}
    return true;
  } catch (e) { return false; }
}

function calcEstimatedKg(seedCount, weather, survivalRate) {
  const survived = Math.floor(seedCount * (survivalRate / 100));
  const kgPerPlant = (weather === 'cold') ? (1 / 10) : (1 / 12);
  return (survived * kgPerPlant).toFixed(2);
}

function showToast(msg, type = 'success') {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.className = `toast toast-${type} show`;
  setTimeout(() => toast.classList.remove('show'), 3000);
}

function setLoading(show) {
  const loader = document.getElementById('loader');
  if (loader) loader.style.display = show ? 'flex' : 'none';
}

// ===== UNDO (ย้อนกลับการบันทึก/เปลี่ยนสถานะล่าสุด) =====
let _vfUndoFn = null;
let _vfUndoTimer = null;
// เสนอปุ่มย้อนกลับ: msg = ข้อความ, undoFn = ฟังก์ชัน async ที่คืนค่ากลับสภาพเดิม
function vfOfferUndo(msg, undoFn) {
  _vfUndoFn = undoFn;
  const bar = document.getElementById('undo-bar');
  if (!bar) return;
  document.getElementById('undo-msg').textContent = msg || 'บันทึกแล้ว';
  bar.classList.add('show');
  clearTimeout(_vfUndoTimer);
  _vfUndoTimer = setTimeout(() => { bar.classList.remove('show'); _vfUndoFn = null; }, 8000);
}
function vfHideUndo() {
  clearTimeout(_vfUndoTimer);
  _vfUndoFn = null;
  document.getElementById('undo-bar')?.classList.remove('show');
}
async function vfDoUndo() {
  const fn = _vfUndoFn;
  vfHideUndo();
  if (!fn) return;
  setLoading(true);
  try {
    await fn();
    showToast('ย้อนกลับแล้ว');
  } catch (err) {
    console.error(err);
    showToast('ย้อนกลับไม่สำเร็จ: ' + (err.message || err), 'error');
  } finally {
    setLoading(false);
  }
}

// เพิ่มแถวใหม่แบบย้อนกลับได้ (ย้อน = ลบแถวที่เพิ่ง insert) — คืน { data, error }
// ===== ออเดอร์ "ส่งแล้ว" → บันทึกรายรับอัตโนมัติ =====
// ผูกรายรับกับออเดอร์ด้วยช่อง notes (ไม่ต้องเพิ่มคอลัมน์ในฐานข้อมูล)
function vfOrderIncomeNote(orderId) { return `จากออเดอร์ [order:${orderId}]`; }

// ทำให้รายรับตรงกับสถานะออเดอร์: ส่งแล้ว = มีรายรับ 1 แถว (ตามวันที่ส่ง) · ยังไม่ส่ง/ลบออเดอร์ = ไม่มีรายรับ
// คืน { action: 'added'|'updated'|'removed'|'none', amount }
async function vfSyncOrderIncome(orderId) {
  const note = vfOrderIncomeNote(orderId);
  const [{ data: o }, { data: linked }] = await Promise.all([
    db.from('orders').select('*').eq('id', orderId).single(),
    db.from('income').select('id').eq('notes', note)
  ]);
  const rows = linked || [];
  let action = 'none', amount = 0;
  if (!o || !o.delivered) {
    for (const r of rows) await db.from('income').delete().eq('id', r.id);
    if (rows.length) action = 'removed';
  } else {
    const price = (typeof INCOME_PRICE_PER_KG !== 'undefined') ? INCOME_PRICE_PER_KG : 100;
    const kg = parseFloat(o.kg) || 0;
    amount = parseFloat((kg * price).toFixed(2));
    const payload = {
      income_date: o.order_date || new Date().vfDay(),
      vegetable_type: o.vegetable_type || null,
      kg_sold: kg, price_per_kg: price, total_amount: amount,
      buyer: o.customer_name, channel: 'delivery', notes: note
    };
    let error;
    if (rows.length) {
      ({ error } = await db.from('income').update(payload).eq('id', rows[0].id));
      for (const r of rows.slice(1)) await db.from('income').delete().eq('id', r.id);   // กันซ้ำ
      action = 'updated';
    } else {
      ({ error } = await db.from('income').insert(payload));
      action = 'added';
    }
    if (error) throw error;
  }
  // รีเฟรชหน้าการเงินถ้าเคยเปิดแล้ว
  if (typeof initialized !== 'undefined' && initialized.has('finance')) {
    if (typeof loadIncomeList === 'function') loadIncomeList();
    if (typeof loadFinanceSummary === 'function') loadFinanceSummary();
  }
  return { action, amount };
}

// เรียกหลังเปลี่ยนสถานะ/แก้/ลบออเดอร์ — แจ้งผลสั้น ๆ
async function vfSyncOrderIncomeToast(orderId, quiet) {
  try {
    const { action, amount } = await vfSyncOrderIncome(orderId);
    if (quiet) return;
    const baht = '฿' + amount.toLocaleString('th-TH', { maximumFractionDigits: 0 });
    if (action === 'added') showToast(`✅ ส่งแล้ว · บันทึกรายรับ ${baht} อัตโนมัติ`);
    else if (action === 'updated') showToast(`อัปเดตรายรับเป็น ${baht} แล้ว`);
    else if (action === 'removed') showToast('ยกเลิกส่ง · ลบรายรับของออเดอร์นี้แล้ว');
  } catch (e) {
    console.error(e);
    showToast('บันทึกรายรับอัตโนมัติไม่สำเร็จ: ' + (e.message || e), 'error');
  }
}

async function vfInsertUndoable(table, payload, msg, onDone) {
  const { data, error } = await db.from(table).insert(payload).select();
  if (error) return { data: null, error };
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.id) {
    vfOfferUndo(msg, async () => {
      await db.from(table).delete().eq('id', row.id);
      if (typeof onDone === 'function') onDone();
    });
  }
  return { data: row, error: null };
}

// อัปเดตแถวโดยจำค่าเดิมไว้ให้ย้อนกลับได้ — คืน { error }
async function vfUpdateUndoable(table, id, patch, msg, onDone) {
  const { data: prev } = await db.from(table).select('*').eq('id', id).single();
  const { error } = await db.from(table).update(patch).eq('id', id);
  if (error) return { error };
  if (prev) {
    // เก็บเฉพาะคีย์ที่ถูกแก้ เพื่อคืนค่าเดิม
    const revert = {};
    Object.keys(patch).forEach(k => { revert[k] = prev[k]; });
    vfOfferUndo(msg, async () => {
      await db.from(table).update(revert).eq('id', id);
      if (typeof onDone === 'function') onDone();
    });
  }
  return { error: null };
}

// ปิดป๊อปอัพที่ครอบปุ่มนี้อยู่ (ปุ่มกากบาท)
function vfCloseModal(btn) {
  const ov = btn.closest('.modal-overlay');
  if (ov) ov.style.display = 'none';
}

// แสดงรูปขนาดใหญ่ (lightbox) — แตะที่ไหนก็ปิด
function openImageViewer(src) {
  if (!src) return;
  const v = document.getElementById('img-viewer');
  document.getElementById('img-viewer-img').src = src;
  v.classList.add('open');
}
function closeImageViewer() {
  const v = document.getElementById('img-viewer');
  v.classList.remove('open');
  document.getElementById('img-viewer-img').src = '';
}

// ย่อรูปเป็น data URL (ใช้ร่วมกันหลายหน้า)
function vfCompressImage(file, maxDim = 1280, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) { height = Math.round(height * maxDim / width); width = maxDim; }
        else if (height >= width && height > maxDim) { width = Math.round(width * maxDim / height); height = maxDim; }
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ============================================================
//  Styled confirm dialog (replaces native confirm)
// ============================================================
let _vfConfirmResolve = null;
function vfConfirm(message, { okLabel = 'ตกลง', danger = true, icon = '🗑️' } = {}) {
  return new Promise(resolve => {
    _vfConfirmResolve = resolve;
    const el = document.getElementById('vf-confirm');
    if (!el) { resolve(window.confirm(message)); return; }
    document.getElementById('vf-confirm-msg').textContent = message;
    document.getElementById('vf-confirm-icon').textContent = icon;
    const ok = document.getElementById('vf-confirm-ok');
    ok.textContent = okLabel;
    ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    el.style.display = 'flex';
  });
}
function vfConfirmResolve(val) {
  const el = document.getElementById('vf-confirm');
  if (el) el.style.display = 'none';
  if (_vfConfirmResolve) { _vfConfirmResolve(val); _vfConfirmResolve = null; }
}

// ============================================================
//  SEED DATA — runs once so the UI has content to display
// ============================================================
(function seedOnce() {
  if (VF_USE_CLOUD) return;                                  // never seed a real cloud DB
  if (localStorage.getItem(VF_PREFIX + 'seeded')) return;

  const today = new Date();
  const iso = (offsetDays) => {
    const d = new Date(today);
    d.setDate(d.getDate() + offsetDays);
    return d.vfDay();
  };
  const VEG = ['green_oak', 'red_oak', 'finley', 'cos', 'butterhead'];

  // Plots T1–T15
  const plots = [];
  for (let i = 1; i <= 15; i++) {
    const code = 'T' + i;
    if (i <= 8) {
      const veg = VEG[i % VEG.length];
      const plantOffset = -(10 + i * 2);
      const harvested = i <= 3;
      plots.push({
        id: vfUuid(), plot_code: code, vegetable_type: veg,
        plant_date: iso(plantOffset), plant_age_days: -plantOffset,
        harvest_date: iso(plantOffset + 30),
        estimated_kg: +(8 + i * 1.5).toFixed(2),
        actual_kg: harvested ? +(7 + i * 1.3).toFixed(2) : null,
        is_harvested: harvested,
        harvest_notes: harvested ? 'เก็บเกี่ยวตามรอบ' : null,
        cycle_count: harvested ? 2 : 1,
        seed_batch_id: null, qr_code_url: null,
        created_at: new Date().toISOString()
      });
    } else {
      plots.push({
        id: vfUuid(), plot_code: code, vegetable_type: null,
        plant_date: null, plant_age_days: null, harvest_date: null,
        estimated_kg: null, actual_kg: null, is_harvested: false,
        harvest_notes: null, cycle_count: 1, seed_batch_id: null,
        qr_code_url: null, created_at: new Date().toISOString()
      });
    }
  }
  Store.set('plots', plots);

  // Seed batches (6 — for dashboard chart)
  const weathers = ['hot', 'rainy', 'cold', 'hot', 'cold', 'rainy'];
  const seed_batches = weathers.map((w, idx) => {
    const sd = iso(-(60 - idx * 9));
    const count = 400 + idx * 120;
    const survival = getSurvivalRate(w);
    return {
      id: vfUuid(), seed_date: sd,
      vegetable_types: [VEG[idx % VEG.length], VEG[(idx + 1) % VEG.length]],
      seed_count: count, weather_condition: w, survival_rate: survival,
      harvest_date: addDays(sd, 45),
      estimated_kg: +calcEstimatedKg(count, w, survival),
      notes: 'รอบเพาะปกติ', created_at: new Date(Date.now() - (6 - idx) * 86400000).toISOString()
    };
  });
  Store.set('seed_batches', seed_batches);

  // Problems
  Store.set('problems', [
    { id: vfUuid(), plot_code: 'T2', problem_date: iso(-3), problem_type: 'worm', severity: 'medium', description: 'พบหนอนกัดใบ', solution: 'ฉีดสมุนไพรไล่แมลง', photo_url: null, cycle_number: 1, resolved: false, created_at: new Date().toISOString() },
    { id: vfUuid(), plot_code: 'T5', problem_date: iso(-5), problem_type: 'fungus', severity: 'high', description: 'เชื้อราที่โคนต้น', solution: '', photo_url: null, cycle_number: 1, resolved: false, created_at: new Date().toISOString() },
    { id: vfUuid(), plot_code: 'T1', problem_date: iso(-12), problem_type: 'burned_leaf', severity: 'low', description: 'ใบไหม้จากแดด', solution: 'ขึงสแลน', photo_url: null, cycle_number: 1, resolved: true, created_at: new Date().toISOString() },
  ]);

  // Todos (today + a couple)
  Store.set('todos', [
    { id: vfUuid(), todo_date: iso(0), task: 'รดน้ำแปลง T1–T8', is_done: true, sort_order: 0, created_at: new Date().toISOString() },
    { id: vfUuid(), todo_date: iso(0), task: 'ตรวจหนอนแปลง T2', is_done: false, sort_order: 1, created_at: new Date().toISOString() },
    { id: vfUuid(), todo_date: iso(0), task: 'เตรียมแพ็คผักส่งลูกค้า', is_done: false, sort_order: 2, created_at: new Date().toISOString() },
  ]);

  // Income & Expenses (recent — for finance chart)
  const income = [];
  const expenses = [];
  const cats = ['seed', 'fertilizer', 'labor', 'utility', 'packaging', 'transport'];
  for (let k = 0; k < 8; k++) {
    const kg = 10 + k * 3;
    const price = 45 + (k % 3) * 5;
    income.push({
      id: vfUuid(), income_date: iso(-(k * 5 + 1)), plot_code: 'T' + ((k % 8) + 1),
      vegetable_type: VEG[k % VEG.length], kg_sold: kg, price_per_kg: price,
      total_amount: kg * price, buyer: ['ตลาดสด', 'ร้านสลัด', 'ส่งตรง'][k % 3],
      channel: ['market', 'delivery', 'direct', 'wholesale'][k % 4],
      notes: '', created_at: new Date().toISOString()
    });
    expenses.push({
      id: vfUuid(), expense_date: iso(-(k * 5 + 2)), category: cats[k % cats.length],
      amount: 200 + k * 80, description: 'ค่าใช้จ่ายฟาร์ม', notes: '',
      created_at: new Date().toISOString()
    });
  }
  Store.set('income', income);
  Store.set('expenses', expenses);

  // Customers
  Store.set('customers', [
    { id: vfUuid(), name: 'ร้านสลัดเฮลตี้', address: 'อ.เมือง', weekly_kg: 25, type: 'customer', tag: 'regular', notes: 'รับทุกวันจันทร์', created_at: new Date().toISOString() },
    { id: vfUuid(), name: 'ตลาดสดเทศบาล', address: 'ในเมือง', weekly_kg: 40, type: 'customer', tag: 'regular', notes: '', created_at: new Date().toISOString() },
    { id: vfUuid(), name: 'ฟาร์มเพื่อนบ้าน', address: 'ต.หนองหาร', weekly_kg: 15, type: 'farm', tag: 'general', notes: 'แลกเปลี่ยนผลผลิต', created_at: new Date().toISOString() },
    { id: vfUuid(), name: 'ลูกค้าใหม่ออนไลน์', address: 'กรุงเทพฯ', weekly_kg: 8, type: 'customer', tag: 'new', notes: 'สั่งผ่านเพจ', created_at: new Date().toISOString() },
  ]);

  // Calendar activities (a few)
  Store.set('calendar_activities', [
    { id: vfUuid(), activity_date: iso(-3), activity_type: 'problem', reference_id: null, plot_code: 'T2', summary: 'พบหนอนแปลง T2', created_at: new Date().toISOString() },
    { id: vfUuid(), activity_date: iso(0), activity_type: 'todo', reference_id: null, plot_code: null, summary: 'งานวันนี้ 3 รายการ', created_at: new Date().toISOString() },
    { id: vfUuid(), activity_date: iso(2), activity_type: 'harvesting', reference_id: null, plot_code: 'T4', summary: 'กำหนดเก็บเกี่ยว T4', created_at: new Date().toISOString() },
  ]);

  // Plot cycle history
  Store.set('plot_cycles', [
    { id: vfUuid(), plot_code: 'T1', cycle_number: 1, vegetable_type: 'green_oak', plant_date: iso(-45), harvest_date: iso(-15), actual_kg: 9.2, notes: 'รอบแรก', created_at: new Date().toISOString() },
  ]);

  localStorage.setItem(VF_PREFIX + 'seeded', '1');
})();
