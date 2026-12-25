// js/nursery.js — คลังต้นกล้าสำรอง + บันทึกผักเสีย/ทิ้งผัก + แผนกู้รอบไม่ให้ผักขาดช่วง
//
// คลังต้นกล้า (ประมาณ) ต่อรอบเพาะ = เมล็ด × อัตรารอด − ที่ลงแปลงไปแล้ว − ที่เสียในโรงอนุบาล
//   · ลงแปลง 1 ครั้ง = ใช้ต้นกล้า "ต้นต่อแปลง" (ตั้งได้ ค่าเริ่มต้น 270) จับคู่รอบเพาะจากอายุต้นกล้าตอนปลูก
//   · อายุ < 15 วัน = อนุบาล 1 · 15–24 = อนุบาล 2 · 25–40 = พร้อมลงแปลง · เกิน 40 วันไม่นับ
// ผักเสีย เก็บในตาราง crop_losses (stage: plot = ในแปลง · nursery = ต้นกล้าในโรงอนุบาล)

const NURSERY2_AGE = 15;
const NURSERY_READY_AGE = 25;
const NURSERY_MAX_AGE = 40;
const LOSS_REASONS = { disease: '🍄 โรค/เชื้อรา', pest: '🐛 แมลง/หนอน', rain: '🌧️ ฝน/น้ำขัง', heat: '🥵 แดด/ร้อน', other: '📝 อื่นๆ' };

function nsDays(fromIso, toIso) { return Math.round((new Date(toIso + 'T00:00:00') - new Date(fromIso + 'T00:00:00')) / 86400000); }
function nsShort(iso) { return iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '-'; }
function nsCnt(n) { return Math.round(n || 0).toLocaleString('th-TH'); }
function nsKg(n) { return (n || 0).toLocaleString('th-TH', { maximumFractionDigits: 1 }); }
function nsPlots(n) { return (Math.floor((n || 0) / (vfTarget.plantsPerPlot || 270) * 10) / 10).toLocaleString('th-TH'); }
function nsEsc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// ===== คำนวณคลังต้นกล้า =====
async function vfNurseryStock() {
  const today = new Date().vfDay();
  const from = addDays(today, -(NURSERY_MAX_AGE + 10));
  const [b, p, c, l] = await Promise.all([
    db.from('seed_batches').select('id,seed_date,seed_count,survival_rate,weather_condition,vegetable_types,harvest_date,estimated_kg').gte('seed_date', from),
    db.from('plots').select('plot_code,plant_date,plant_age_days').gte('plant_date', from),
    db.from('plot_cycles').select('plot_code,plant_date').gte('plant_date', from),
    db.from('crop_losses').select('seed_batch_id,plants_lost,stage').eq('stage', 'nursery').gte('loss_date', from)
  ]);
  const ppp = vfTarget.plantsPerPlot || 270;
  const batches = (b.data || []).filter(x => x.seed_date)
    .sort((x, y) => (x.seed_date < y.seed_date ? -1 : 1))
    .map(x => {
      const surv = parseFloat(x.survival_rate) || getSurvivalRate(x.weather_condition);
      const expected = Math.round((parseInt(x.seed_count) || 0) * surv / 100);
      return { id: x.id, seed_date: x.seed_date, veg: x.vegetable_types || [], seed_count: parseInt(x.seed_count) || 0,
        expected, remaining: expected, used: 0, lost: 0, harvest_date: x.harvest_date || addDays(x.seed_date, 45),
        kgPerPlant: expected > 0 && x.estimated_kg ? parseFloat(x.estimated_kg) / expected : 1 / vfPlantsPerKg(x.weather_condition) };
    });

  // ต้นกล้าที่เสียในโรงอนุบาล (ระบุรอบเพาะ)
  ((l && !l.error && l.data) || []).forEach(loss => {
    const bt = batches.find(x => x.id === loss.seed_batch_id);
    if (!bt) return;
    const n = Math.min(bt.remaining, parseInt(loss.plants_lost) || 0);
    bt.remaining -= n; bt.lost += n;
  });

  // การลงแปลง (ตัดซ้ำ: แปลงที่เก็บแล้วยังมีวันปลูกในตาราง plots และในประวัติรอบ)
  const seen = new Set(), plantings = [];
  const addPlanting = (code, date, age) => {
    if (!date) return;
    const k = code + '|' + date;
    if (seen.has(k)) return;
    seen.add(k); plantings.push({ date, age: parseInt(age) || 0 });
  };
  (p.data || []).forEach(x => addPlanting(x.plot_code, x.plant_date, x.plant_age_days));
  (c.data || []).forEach(x => addPlanting(x.plot_code, x.plant_date, 0));
  plantings.sort((x, y) => (x.date < y.date ? -1 : 1));
  plantings.forEach(pl => {
    let need = ppp;
    const targetSeed = pl.age > 0 ? addDays(pl.date, -pl.age) : null;
    // ใช้ได้เฉพาะต้นกล้าที่อายุตอนปลูกอยู่ในช่วงที่ลงแปลงได้จริง (7 วัน – 40 วัน หรือเท่าอายุที่กรอก)
    // กันไม่ให้ไปหักรอบที่แก่เกินใช้ (เช่น ประวัติรอบที่ไม่มีอายุต้นกล้า)
    const maxAge = Math.max(NURSERY_MAX_AGE, pl.age + 3);
    const cands = batches.filter(x => x.remaining > 0 && x.seed_date <= addDays(pl.date, -7) && x.seed_date >= addDays(pl.date, -maxAge));
    if (targetSeed) cands.sort((x, y) => Math.abs(nsDays(x.seed_date, targetSeed)) - Math.abs(nsDays(y.seed_date, targetSeed)));
    for (const bt of cands) {
      if (need <= 0) break;
      const n = Math.min(need, bt.remaining);
      bt.remaining -= n; bt.used += n; need -= n;
    }
  });

  const rows = batches.map(x => {
    const age = nsDays(x.seed_date, today);
    const stage = age > NURSERY_MAX_AGE ? 'old' : age >= NURSERY_READY_AGE ? 'ready' : age >= NURSERY2_AGE ? 'n2' : 'n1';
    return { ...x, age, stage, readyDate: addDays(x.seed_date, NURSERY_READY_AGE) };
  }).filter(x => x.stage !== 'old' && x.remaining > 0);
  const sum = st => rows.filter(x => x.stage === st).reduce((s, x) => s + x.remaining, 0);
  return { rows, ready: sum('ready'), n2: sum('n2'), n1: sum('n1'), ppp, reserve: (vfTarget.reservePlots || 0) * ppp, today };
}

// เมล็ดที่ต้องเพาะชดเชยต้นกล้า n ต้น (ตามอัตรารอดฤดูนี้)
function nsSeedsFor(plants) {
  return Math.ceil(plants / (getSurvivalRate(vfSeasonKey()) / 100) / 10) * 10;
}

// ===== การ์ดคลังต้นกล้า (หน้าเพาะ) =====
async function renderNurseryCard() {
  const el = document.getElementById('nursery-card');
  if (!el) return;
  const s = await vfNurseryStock();
  const ok = s.ready >= s.reserve;
  const nextN2 = s.rows.filter(r => r.stage === 'n2').sort((a, b) => b.age - a.age)[0];
  const short = Math.max(0, s.reserve - s.ready);
  const status = s.reserve <= 0 ? ''
    : ok
      ? `<div class="ns-status ok">✅ มีต้นกล้าสำรองพร้อมลง ≥ ${vfTarget.reservePlots} แปลง — ถ้ามีแปลงเสีย ลงทดแทนได้ทันที ผักออกในราว ${45 - NURSERY_READY_AGE} วัน</div>`
      : `<div class="ns-status warn">⚠️ ต้นกล้าพร้อมลงไม่พอสำรอง (ควรมี ≥ ${nsCnt(s.reserve)} ต้น · ขาด ${nsCnt(short)} ต้น)
          ${nextN2 ? `<br>ชุดถัดไปจะพร้อม ${nsShort(nextN2.readyDate)} (อีก ${Math.max(0, nsDays(s.today, nextN2.readyDate))} วัน)` : ''}
          <br>👉 เพาะสำรองเพิ่ม ~${nsCnt(nsSeedsFor(short))} เมล็ด ถ้ากังวลช่วงนี้ผักเสียบ่อย</div>`;
  const pill = { ready: '<span class="ns-pill ready">พร้อมลง</span>', n2: '<span class="ns-pill n2">อนุบาล 2</span>', n1: '<span class="ns-pill n1">อนุบาล 1</span>' };
  const list = s.rows.slice().sort((a, b) => b.age - a.age).map(r => `
    <div class="ns-row">
      <div><b>เพาะ ${nsShort(r.seed_date)}</b> · อายุ ${r.age} วัน ${pill[r.stage]}
        <div class="ns-sub">${r.veg.map(vfVegName).join(', ') || '-'} · ${r.stage === 'ready' ? 'ลงแปลงได้เลย' : `พร้อมลง ${nsShort(r.readyDate)}`}${r.lost ? ` · เสียไป ${nsCnt(r.lost)}` : ''}</div></div>
      <b class="ns-left">~${nsCnt(r.remaining)} ต้น</b>
    </div>`).join('') || '<div class="text-sub" style="padding:6px 0">ไม่มีต้นกล้าค้างในโรงอนุบาล</div>';

  el.innerHTML = `
    <div class="ns-head"><b>🌱 คลังต้นกล้าสำรอง</b><span>คิดแปลงละ ${nsCnt(s.ppp)} ต้น</span></div>
    <div class="ns-grid">
      <div class="ns-box ready"><span>พร้อมลงแปลง<br><small>อายุ 25–40 วัน</small></span><b>${nsCnt(s.ready)}</b><small>≈ ${nsPlots(s.ready)} แปลง</small></div>
      <div class="ns-box"><span>อนุบาล 2<br><small>อายุ 15–24 วัน</small></span><b>${nsCnt(s.n2)}</b><small>≈ ${nsPlots(s.n2)} แปลง</small></div>
      <div class="ns-box"><span>อนุบาล 1<br><small>อายุไม่ถึง 15 วัน</small></span><b>${nsCnt(s.n1)}</b><small>≈ ${nsPlots(s.n1)} แปลง</small></div>
    </div>
    ${status}
    <details class="ns-details"><summary>ดูต้นกล้าแต่ละรอบเพาะ (${s.rows.length})</summary>${list}</details>
    <button type="button" class="btn btn-outline btn-sm" style="width:100%;margin-top:10px" onclick="openLossModal({stage:'nursery'})">🗑️ บันทึกต้นกล้าเสีย</button>
    <div class="ns-note">ประมาณจาก: เมล็ดที่เพาะ × อัตรารอด − ที่ลงแปลงแล้ว − ที่บันทึกว่าเสีย · ตั้งจำนวนต้นต่อแปลงและจำนวนสำรองได้ที่ "แก้ไขเป้าเพาะเมล็ด"</div>`;
}

// ===== เตือนหน้าแรกเมื่อต้นกล้าสำรองต่ำ =====
async function renderNurseryDash() {
  const el = document.getElementById('dash-nursery');
  if (!el) return;
  try {
    const s = await vfNurseryStock();
    if (s.reserve <= 0 || s.ready >= s.reserve) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="advice-card warn" style="cursor:pointer" onclick="showPage('seeds')">
      <div class="advice-emoji">🌱</div>
      <div class="advice-body"><div class="advice-title">ต้นกล้าสำรองพร้อมลงไม่พอ (มี ${nsCnt(s.ready)} / ควรมี ${nsCnt(s.reserve)} ต้น)</div>
      <div class="advice-action">ถ้ามีแปลงต้องทิ้งตอนนี้ จะไม่มีต้นกล้าลงทดแทน → เพาะสำรองเพิ่ม ~${nsCnt(nsSeedsFor(s.reserve - s.ready))} เมล็ด · แตะเพื่อดูคลังต้นกล้า</div></div>
    </div>`;
  } catch (e) { el.innerHTML = ''; }
}

// ===== บันทึกผักเสีย / ทิ้งผัก =====
let lossCtx = { stage: 'plot', plot: null, plots: [], stock: null, tab: 'add' };

async function openLossModal(opts = {}) {
  lossCtx = { stage: opts.stage || 'plot', plot: opts.plot || null, plots: [], stock: null, tab: 'add' };
  document.getElementById('loss-modal').style.display = 'flex';
  document.getElementById('loss-body').innerHTML = '<div class="text-sub" style="text-align:center;padding:20px">กำลังโหลด...</div>';
  const [{ data: plots }, stock] = await Promise.all([
    db.from('plots').select('*').order('plot_code'),
    vfNurseryStock()
  ]);
  lossCtx.plots = (plots || []).filter(p => p.plant_date && !p.is_harvested)
    .sort((a, b) => (parseInt(a.plot_code.slice(1)) || 0) - (parseInt(b.plot_code.slice(1)) || 0));
  lossCtx.stock = stock;
  setLossTab('add');
}
function closeLossModal() { document.getElementById('loss-modal').style.display = 'none'; }
function setLossTab(tab) {
  lossCtx.tab = tab;
  document.querySelectorAll('#loss-modal .sw-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'add') renderLossForm(); else renderLossHistory();
}

function renderLossForm() {
  const el = document.getElementById('loss-body');
  const ppp = vfTarget.plantsPerPlot || 270;
  const plotOpts = lossCtx.plots.map(p => {
    const h = p.harvest_date || plotHarvestDate(p.plant_date, p.plant_age_days);
    return `<option value="${p.plot_code}" ${p.plot_code === lossCtx.plot ? 'selected' : ''}>${p.plot_code} · ${vfVegName((p.vegetable_type || '').split(',')[0]) || '-'} · ปลูก ${nsShort(p.plant_date)} · เก็บ ${nsShort(h)}${p.estimated_kg ? ` · ~${nsKg(parseFloat(p.estimated_kg))} กก.` : ''}</option>`;
  }).join('');
  const batchOpts = (lossCtx.stock?.rows || []).slice().sort((a, b) => b.age - a.age).map(r =>
    `<option value="${r.id}">เพาะ ${nsShort(r.seed_date)} · อายุ ${r.age} วัน · เหลือ ~${nsCnt(r.remaining)} ต้น</option>`).join('');
  const reasons = Object.entries(LOSS_REASONS).map(([k, v], i) =>
    `<button type="button" class="ls-chip ${i === 0 ? 'active' : ''}" data-reason="${k}" onclick="pickLossChip(this,'reason')">${v}</button>`).join('');

  el.innerHTML = `
    <div class="form-group"><label class="form-label">วันที่</label>
      <input type="date" id="loss-date" class="form-control" value="${new Date().vfDay()}"></div>
    <div class="form-group"><label class="form-label">เสียที่ไหน</label>
      <div class="ls-chips">
        <button type="button" class="ls-chip ${lossCtx.stage === 'plot' ? 'active' : ''}" data-stage="plot" onclick="pickLossChip(this,'stage')">🪴 ในแปลงปลูก</button>
        <button type="button" class="ls-chip ${lossCtx.stage === 'nursery' ? 'active' : ''}" data-stage="nursery" onclick="pickLossChip(this,'stage')">🌱 ต้นกล้าในโรงอนุบาล</button>
      </div></div>

    <div id="loss-plot-sec" style="display:${lossCtx.stage === 'plot' ? 'block' : 'none'}">
      ${lossCtx.plots.length ? `
      <div class="form-group"><label class="form-label">แปลง</label>
        <select id="loss-plot" class="form-control" onchange="updateLossPreview()">${plotOpts}</select></div>
      <div class="form-group"><label class="form-label">เสียแค่ไหน</label>
        <div class="ls-chips">
          <button type="button" class="ls-chip active" data-mode="whole" onclick="pickLossChip(this,'mode')">🗑️ ทิ้งทั้งแปลง</button>
          <button type="button" class="ls-chip" data-mode="part" onclick="pickLossChip(this,'mode')">✂️ เสียบางส่วน</button>
        </div>
        <div id="loss-part" style="display:none;margin-top:10px">
          <input type="range" id="loss-pct" min="10" max="90" step="10" value="30" style="width:100%;accent-color:var(--danger)" oninput="updateLossPreview()">
        </div>
        <div id="loss-preview" class="ls-preview"></div></div>`
      : '<div class="text-sub" style="margin-bottom:12px">ตอนนี้ไม่มีแปลงที่กำลังปลูก</div>'}
    </div>

    <div id="loss-nursery-sec" style="display:${lossCtx.stage === 'nursery' ? 'block' : 'none'}">
      ${batchOpts ? `
      <div class="form-group"><label class="form-label">ต้นกล้ารอบเพาะไหน</label>
        <select id="loss-batch" class="form-control">${batchOpts}</select></div>
      <div class="form-group"><label class="form-label">เสียกี่ต้น</label>
        <input type="number" id="loss-plants" class="form-control" min="1" step="10" placeholder="เช่น 100"></div>`
      : '<div class="text-sub" style="margin-bottom:12px">ไม่มีต้นกล้าค้างในโรงอนุบาล</div>'}
    </div>

    <div class="form-group"><label class="form-label">สาเหตุ</label><div class="ls-chips wrap">${reasons}</div></div>
    <div class="form-group"><label class="form-label">หมายเหตุ</label>
      <input type="text" id="loss-note" class="form-control" placeholder="เช่น เชื้อราลามทั้งแปลงหลังฝนตก 4 วัน"></div>
    <button class="btn btn-primary" style="background:var(--danger);box-shadow:none" onclick="saveLoss()">บันทึกผักเสีย + ดูวิธีกู้รอบ</button>
    <div class="ns-note">คิดแปลงละ ~${nsCnt(ppp)} ต้น (แก้ได้ที่ "แก้ไขเป้าเพาะเมล็ด")</div>`;
  updateLossPreview();
}

function pickLossChip(btn, group) {
  btn.parentElement.querySelectorAll('.ls-chip').forEach(b => b.classList.toggle('active', b === btn));
  if (group === 'stage') {
    lossCtx.stage = btn.dataset.stage;
    document.getElementById('loss-plot-sec').style.display = lossCtx.stage === 'plot' ? 'block' : 'none';
    document.getElementById('loss-nursery-sec').style.display = lossCtx.stage === 'nursery' ? 'block' : 'none';
  }
  if (group === 'mode') {
    const part = btn.dataset.mode === 'part';
    document.getElementById('loss-part').style.display = part ? 'block' : 'none';
  }
  updateLossPreview();
}
function lossPick(group) { return document.querySelector(`#loss-body .ls-chip.active[data-${group}]`)?.dataset[group]; }

function updateLossPreview() {
  const pv = document.getElementById('loss-preview');
  const sel = document.getElementById('loss-plot');
  if (!pv || !sel) return;
  const plot = lossCtx.plots.find(p => p.plot_code === sel.value);
  if (!plot) { pv.innerHTML = ''; return; }
  const pct = lossPick('mode') === 'part' ? parseInt(document.getElementById('loss-pct').value) : 100;
  const ppp = vfTarget.plantsPerPlot || 270;
  const kg = (parseFloat(plot.estimated_kg) || 0) * pct / 100;
  pv.innerHTML = `เสีย <b>${pct}%</b> ≈ ${nsCnt(ppp * pct / 100)} ต้น${kg ? ` · ผักหายไป ~${nsKg(kg)} กก.` : ''}${pct === 100 ? ' · แปลงจะว่าง พร้อมลงรอบใหม่' : ''}`;
}

async function saveLoss() {
  const date = document.getElementById('loss-date').value || new Date().vfDay();
  const reason = lossPick('reason') || 'other';
  const note = document.getElementById('loss-note').value.trim();
  const ppp = vfTarget.plantsPerPlot || 270;
  let rec, plot = null, batch = null, whole = false, pct = 100;

  if (lossCtx.stage === 'plot') {
    const sel = document.getElementById('loss-plot');
    plot = sel && lossCtx.plots.find(p => p.plot_code === sel.value);
    if (!plot) return showToast('กรุณาเลือกแปลง', 'error');
    whole = lossPick('mode') !== 'part';
    pct = whole ? 100 : parseInt(document.getElementById('loss-pct').value);
    const kg = Math.round((parseFloat(plot.estimated_kg) || 0) * pct / 100 * 10) / 10;
    rec = { loss_date: date, stage: 'plot', plot_code: plot.plot_code, vegetable_type: plot.vegetable_type,
      plants_lost: Math.round(ppp * pct / 100), kg_lost: kg, whole_plot: whole, reason, note: note || null,
      expected_harvest: plot.harvest_date || plotHarvestDate(plot.plant_date, plot.plant_age_days) };
  } else {
    const sel = document.getElementById('loss-batch');
    batch = sel && (lossCtx.stock?.rows || []).find(r => r.id === sel.value);
    const n = parseInt(document.getElementById('loss-plants')?.value);
    if (!batch) return showToast('กรุณาเลือกรอบเพาะ', 'error');
    if (!(n > 0)) return showToast('กรุณาใส่จำนวนต้นที่เสีย', 'error');
    rec = { loss_date: date, stage: 'nursery', seed_batch_id: batch.id, vegetable_type: batch.veg.join(',') || null,
      plants_lost: n, kg_lost: Math.round(n * batch.kgPerPlant * 10) / 10, whole_plot: false, reason, note: note || null,
      expected_harvest: batch.harvest_date };
  }

  setLoading(true);
  try {
    const { error } = await db.from('crop_losses').insert(rec);
    if (error) throw error;
    if (plot && whole) {
      // ปิดรอบนี้เป็น "ทิ้งผัก" (0 กก.) แล้วเคลียร์แปลงให้พร้อมลงรอบใหม่
      await db.from('plot_cycles').insert({ plot_code: plot.plot_code, cycle_number: plot.cycle_count || 1,
        vegetable_type: plot.vegetable_type, plant_date: plot.plant_date, harvest_date: date, actual_kg: 0,
        notes: `ทิ้งผัก: ${LOSS_REASONS[reason]}${note ? ' · ' + note : ''}` });
      await db.from('plots').update({ vegetable_type: null, plant_date: null, plant_age_days: null, harvest_date: null,
        estimated_kg: null, photo_url: null, actual_kg: null, is_harvested: false, harvest_notes: null,
        cycle_count: (plot.cycle_count || 1) + 1, updated_at: new Date().toISOString() }).eq('plot_code', plot.plot_code);
    } else if (plot) {
      await db.from('plots').update({ estimated_kg: Math.round((parseFloat(plot.estimated_kg) || 0) * (100 - pct) / 100 * 10) / 10,
        updated_at: new Date().toISOString() }).eq('plot_code', plot.plot_code);
    }
    await db.from('calendar_activities').insert({ activity_date: date, activity_type: 'problem', plot_code: plot ? plot.plot_code : null,
      summary: plot ? `ทิ้งผักแปลง ${plot.plot_code}${whole ? ' ทั้งแปลง' : ` ${pct}%`} (${LOSS_REASONS[reason]})`
        : `ต้นกล้าเสีย ${nsCnt(rec.plants_lost)} ต้น (${LOSS_REASONS[reason]})` });
    showToast('บันทึกผักเสียแล้ว');
    nsRefreshViews();
    await renderRecoveryPlan(rec, plot, batch, whole);
  } catch (e) {
    console.error(e);
    showToast('บันทึกไม่สำเร็จ — ต้องสร้างตาราง crop_losses ใน Supabase ก่อน (' + (e.message || e) + ')', 'error');
  } finally { setLoading(false); }
}

function nsRefreshViews() {
  if (typeof initialized === 'undefined') return;
  if (initialized.has('plots') && typeof loadAllPlots === 'function') loadAllPlots();
  if (initialized.has('seeds')) renderNurseryCard();
  if (initialized.has('dashboard')) renderNurseryDash();
}

// ===== แผนกู้รอบ: ลงต้นกล้าสำรอง / เพาะชดเชย / ระหว่างรอ =====
async function renderRecoveryPlan(rec, plot, batch, whole) {
  const el = document.getElementById('loss-body');
  const s = await vfNurseryStock();
  const today = s.today;
  const need = rec.plants_lost;
  const goalW = vfWeeklyTargetKg();

  // ผลกระทบต่อสัปดาห์ที่ผักจะออก (จากแปลงที่ยังปลูกอยู่)
  const h = rec.expected_harvest;
  let impact = '';
  if (h) {
    const ws = (() => { const d = new Date(h + 'T00:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.vfDay(); })();
    const { data: plots } = await db.from('plots').select('plant_date,plant_age_days,harvest_date,estimated_kg,is_harvested');
    const left = (plots || []).filter(p => p.plant_date && !p.is_harvested).reduce((sum, p) => {
      const hd = p.harvest_date || plotHarvestDate(p.plant_date, p.plant_age_days);
      return hd >= ws && hd <= addDays(ws, 6) ? sum + (parseFloat(p.estimated_kg) || 0) : sum;
    }, 0);
    impact = `<div class="rp-impact">สัปดาห์ผักออก <b>${nsShort(ws)} – ${nsShort(addDays(ws, 6))}</b>: ผักจากแปลงเหลือ ~${nsKg(left)} กก. จากเป้า ${nsKg(goalW)} กก.
      ${left < goalW ? `<b style="color:var(--danger)">→ ขาด ~${nsKg(goalW - left)} กก.</b>` : '<b style="color:var(--primary)">→ ยังพอ</b>'}</div>`;
  }

  // 1) ต้นกล้าสำรอง
  const readyRows = s.rows.filter(r => r.stage === 'ready').sort((a, b) => b.age - a.age);
  const best = readyRows[0];
  const nextN2 = s.rows.filter(r => r.stage === 'n2').sort((a, b) => b.age - a.age)[0];
  let opt1;
  if (best) {
    const harvest = addDays(today, Math.max(0, 45 - best.age));
    opt1 = `<div class="rp-opt ok"><div class="rp-t">1️⃣ ลงต้นกล้าสำรองแทน <span class="rp-tag">เร็วที่สุด</span></div>
      <div class="rp-d">มีต้นกล้าพร้อมลง ~${nsCnt(s.ready)} ต้น · ใช้ชุดเพาะ ${nsShort(best.seed_date)} (อายุ ${best.age} วัน, ~${nsCnt(best.remaining)} ต้น)
      <br>ลงวันนี้ → ผักออก ~<b>${nsShort(harvest)}</b> (อีก ${nsDays(today, harvest)} วัน)${s.ready < need ? `<br>⚠️ ต้นกล้าพร้อมลงมีน้อยกว่าที่เสีย (${nsCnt(need)} ต้น)` : ''}</div>
      ${plot && whole ? `<button class="btn btn-primary btn-sm" onclick="nsReplant('${plot.plot_code}','${best.id}')">🪴 ลงต้นกล้าที่แปลง ${plot.plot_code} ตอนนี้</button>`
        : plot ? `<div class="rp-d">👉 ปลูกซ่อมจุดที่เสียในแปลง ${plot.plot_code} ด้วยชุดนี้ ~${nsCnt(need)} ต้น</div>` : ''}
    </div>`;
  } else if (nextN2) {
    const harvest = addDays(nextN2.readyDate, 45 - NURSERY_READY_AGE);
    opt1 = `<div class="rp-opt warn"><div class="rp-t">1️⃣ รอต้นกล้าชุดถัดไป</div>
      <div class="rp-d">ตอนนี้ไม่มีต้นกล้าพร้อมลง · ชุดเพาะ ${nsShort(nextN2.seed_date)} จะพร้อม <b>${nsShort(nextN2.readyDate)}</b> (อีก ${Math.max(0, nsDays(today, nextN2.readyDate))} วัน) → ผักออก ~${nsShort(harvest)}</div></div>`;
  } else {
    opt1 = `<div class="rp-opt bad"><div class="rp-t">1️⃣ ไม่มีต้นกล้าสำรอง</div>
      <div class="rp-d">ต้องเพาะใหม่ (ข้อ 2) · ครั้งหน้าเก็บต้นกล้าสำรองไว้ ≥ ${vfTarget.reservePlots || 1} แปลง จะลงทดแทนได้ทันที</div></div>`;
  }

  // 2) เพาะชดเชย
  const seeds = nsSeedsFor(need);
  const sowHarvest = addDays(today, 45);
  const task = `🌱 เพาะเพิ่มด่วน ${nsCnt(seeds)} เมล็ด (ชดเชยผักเสีย${plot ? ' แปลง ' + plot.plot_code : 'ในโรงอนุบาล'})`;
  const opt2 = `<div class="rp-opt"><div class="rp-t">2️⃣ เพาะชดเชย</div>
    <div class="rp-d">เพาะเพิ่ม ~<b>${nsCnt(seeds)} เมล็ด</b> วันนี้ (ชดเชย ${nsCnt(need)} ต้น ตามอัตรารอดฤดูนี้) → ผักออก ~${nsShort(sowHarvest)}
    <br>และเติมคลังต้นกล้าสำรองที่ใช้ไป</div>
    <button class="btn btn-outline btn-sm" onclick="nsAddSowTodo(this, ${JSON.stringify(task).replace(/"/g, '&quot;')})">➕ เพิ่มงานเพาะด่วนใน To-do วันนี้</button></div>`;

  // 3) ระหว่างรอ
  const opt3 = `<div class="rp-opt"><div class="rp-t">3️⃣ ระหว่างรอ ไม่ให้ลูกค้าขาดผัก</div>
    <div class="rp-d">• เลื่อนเก็บแปลงอื่นเร็ว/ช้า 2–3 วัน ให้ผักออกครอบคลุมสัปดาห์ที่ขาด
    <br>• รับผักจากฟาร์มเครือข่ายมาเสริม
    <br>• แจ้งลูกค้าล่วงหน้า ลดจำนวนชั่วคราว ให้ลูกค้าประจำก่อน หรือเสนอผักชนิดอื่นแทน</div></div>`;

  el.innerHTML = `
    <div class="rp-done">✅ บันทึกแล้ว · ${rec.stage === 'plot' ? `แปลง ${rec.plot_code}${whole ? ' ทิ้งทั้งแปลง' : ''}` : 'ต้นกล้าในโรงอนุบาล'} · เสีย ~${nsCnt(need)} ต้น${rec.kg_lost ? ` · ~${nsKg(rec.kg_lost)} กก.` : ''}</div>
    ${impact}
    <div class="sw-h">🛠️ วิธีกู้รอบ ไม่ให้ผักขาดช่วง</div>
    ${opt1}${opt2}${opt3}
    <button class="btn btn-outline" style="width:100%;margin-top:10px" onclick="setLossTab('add')">บันทึกรายการอื่น</button>`;
}

async function nsAddSowTodo(btn, task) {
  const { error } = await db.from('todos').insert({ todo_date: new Date().vfDay(), task, is_done: false, sort_order: 99 });
  if (error) return showToast('เพิ่มงานไม่สำเร็จ', 'error');
  btn.disabled = true; btn.textContent = '✓ เพิ่มใน To-do วันนี้แล้ว';
  showToast('เพิ่มงานเพาะด่วนใน To-do แล้ว');
  if (typeof initialized !== 'undefined' && initialized.has('dashboard')) loadDashboard();
}

// ไปหน้าแปลง เลือกแปลง แล้วกรอกชนิดผัก/อายุต้นกล้า/วันปลูกให้ — กดบันทึกเองอีกครั้ง
async function nsReplant(plotCode, batchId) {
  const s = await vfNurseryStock();
  const bt = s.rows.find(r => r.id === batchId);
  closeLossModal();
  showPage('plots');
  for (let i = 0; i < 30 && !document.getElementById(`plot-card-${plotCode}`); i++) await new Promise(r => setTimeout(r, 100));
  vfPendingPlant = { veg: (bt?.veg || []).join(','), age: bt?.age || NURSERY_READY_AGE, lot: `ต้นกล้าเพาะ ${nsShort(bt?.seed_date)}` };
  selectPlot(plotCode);
}

// ===== ประวัติผักเสีย =====
async function renderLossHistory() {
  const el = document.getElementById('loss-body');
  const { data, error } = await db.from('crop_losses').select('*').order('loss_date', { ascending: false }).limit(200);
  if (error) { el.innerHTML = '<div class="text-sub" style="padding:12px">ยังไม่มีตาราง crop_losses ใน Supabase</div>'; return; }
  const rows = data || [];
  if (!rows.length) { el.innerHTML = '<div class="empty-state" style="padding:20px">ยังไม่มีบันทึกผักเสีย 👍</div>'; return; }
  const since = addDays(new Date().vfDay(), -90);
  const recent = rows.filter(r => r.loss_date >= since);
  const tot = recent.reduce((a, r) => ({ plants: a.plants + (r.plants_lost || 0), kg: a.kg + (parseFloat(r.kg_lost) || 0) }), { plants: 0, kg: 0 });
  const byReason = {}, byPlot = {};
  recent.forEach(r => {
    const k = r.reason || 'other';
    byReason[k] = byReason[k] || { n: 0, kg: 0 };
    byReason[k].n++; byReason[k].kg += parseFloat(r.kg_lost) || 0;
    if (r.plot_code) byPlot[r.plot_code] = (byPlot[r.plot_code] || 0) + 1;
  });
  const reasonLines = Object.entries(byReason).sort((a, b) => b[1].n - a[1].n)
    .map(([k, v]) => `<span class="ls-tag">${LOSS_REASONS[k] || k} ×${v.n}</span>`).join('');
  const plotTop = Object.entries(byPlot).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, v]) => `${k} (${v} ครั้ง)`).join(' · ');
  const list = rows.map(r => `
    <div class="ls-row">
      <div class="ls-main"><b>${nsShort(r.loss_date)} · ${r.stage === 'plot' ? `แปลง ${r.plot_code}${r.whole_plot ? ' ทิ้งทั้งแปลง' : ''}` : '🌱 ต้นกล้าในโรงอนุบาล'}</b>
        <span>${LOSS_REASONS[r.reason] || ''} · ${nsCnt(r.plants_lost)} ต้น${r.kg_lost ? ` · ~${nsKg(parseFloat(r.kg_lost))} กก.` : ''}${r.note ? ` · ${nsEsc(r.note)}` : ''}</span></div>
      <button class="pe-del" onclick="deleteLoss('${r.id}')" aria-label="ลบ">×</button>
    </div>`).join('');
  el.innerHTML = `
    <div class="sw-summary">
      <div><span>90 วันล่าสุด เสียไป</span><b>${nsCnt(tot.plants)} ต้น</b></div>
      <div><span>ผักหายไป</span><b>~${nsKg(tot.kg)} กก.</b></div>
      <div><span>จำนวนครั้ง</span><b>${recent.length} ครั้ง</b></div>
    </div>
    ${reasonLines ? `<div class="sw-h">สาเหตุหลัก</div><div class="ls-tags">${reasonLines}</div>` : ''}
    ${plotTop ? `<div class="ns-note" style="margin-top:6px">แปลงที่เสียบ่อย: <b>${plotTop}</b> — ลองปรับดิน/พักแปลง</div>` : ''}
    <div class="sw-h">รายการทั้งหมด</div>
    <div class="card" style="padding:4px 14px">${list}</div>
    <div class="ns-note">ลบรายการ = ลบแค่บันทึก ไม่คืนข้อมูลแปลง</div>`;
}

async function deleteLoss(id) {
  if (!(await vfConfirm('ลบบันทึกผักเสียนี้? (ไม่คืนข้อมูลแปลง)', { okLabel: 'ลบ' }))) return;
  await db.from('crop_losses').delete().eq('id', id);
  showToast('ลบแล้ว');
  renderLossHistory();
  nsRefreshViews();
}
