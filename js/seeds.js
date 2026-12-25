// js/seeds.js — บันทึกรอบเพาะเมล็ด

let editSeedId = null;
// เป้าหมาย (กก./สัปดาห์) + เป้าเพาะรายคน คำนวณจากค่าที่ตั้งไว้ — ดู vfTarget ใน supabase.js
// ชื่อเดิม → ชื่อใหม่ (แปลงให้อัตโนมัติทั้งประวัติเก่าและการนับเป้า)
const SOWER_ALIAS = { 'ปาล์ม': 'มาริโอ้', 'เปิ้ล': '애플' };
function sowerName(raw) { return SOWER_ALIAS[raw] || raw || ''; }
function sowerRawNames(displayName) {
  return [displayName, ...Object.keys(SOWER_ALIAS).filter(o => SOWER_ALIAS[o] === displayName)];
}

// ฤดูปัจจุบันตามเดือน (ไทย) + อัตรารอด (ฟิกตามฤดู)
function currentSeason(d = new Date()) {
  const m = d.getMonth() + 1;
  if (m >= 11 || m <= 2) return { key: 'cold',  label: 'หน้าหนาว',      rate: getSurvivalRate('cold') };
  if (m >= 3 && m <= 5)  return { key: 'hot',   label: 'หน้าร้อน',      rate: getSurvivalRate('hot') };
  return { key: 'rainy', label: 'หน้าฝน (ฝนสลับแดด)', rate: getSurvivalRate('rainy') };
}

// แถบความคืบหน้าเป้าหมายเพาะเดือนนี้ — ใช้กิโลคาดการณ์ (คำนวณตามฤดูแล้ว)
async function renderSeedGoal() {
  if (typeof renderNurseryCard === 'function') renderNurseryCard();   // คลังต้นกล้าสำรอง (โหลดแยก)
  const ssEl = document.getElementById('seed-season');
  if (ssEl) {
    const s = currentSeason();
    ssEl.innerHTML = `🌤️ ฤดูนี้: <b>${s.label}</b> · อัตรารอด <b style="color:var(--primary)">${s.rate}%</b>`;
  }
  const weekGoal = vfSeedsPerWeek();               // เป้าเพาะ (เมล็ด/สัปดาห์) ฟิกทุกฤดู
  const goal = weekGoal * 4;                       // เป้าเดือน = เป้าสัปดาห์ × 4
  const now = new Date(), yr = now.getFullYear(), mo = String(now.getMonth() + 1).padStart(2, '0');
  const start = `${yr}-${mo}-01`;
  const nm = new Date(yr, now.getMonth() + 1, 1);
  const next = `${nm.getFullYear()}-${String(nm.getMonth() + 1).padStart(2, '0')}-01`;
  const today = new Date().vfDay();
  const wd = new Date(today); wd.setDate(wd.getDate() - ((wd.getDay() + 6) % 7));
  const weekStart = wd.vfDay(), weekEnd = addDays(weekStart, 7);
  const qFrom = weekStart < start ? weekStart : start;

  const { data } = await db.from('seed_batches').select('estimated_kg,seed_date,seed_count')
    .gte('seed_date', qFrom).lt('seed_date', next > weekEnd ? next : weekEnd);
  const inMonth = (data || []).filter(b => b.seed_date >= start && b.seed_date < next);
  const inWeek = (data || []).filter(b => b.seed_date >= weekStart && b.seed_date < weekEnd);
  const sumSeeds = rows => rows.reduce((s, b) => s + (parseInt(b.seed_count) || 0), 0);
  const sumKg = rows => rows.reduce((s, b) => s + parseFloat(b.estimated_kg || 0), 0);

  const fmt = n => n.toLocaleString('th-TH', { maximumFractionDigits: 1 });
  const cnt = n => n.toLocaleString('th-TH');
  const tEl = document.getElementById('seed-goal-target');
  if (tEl) tEl.textContent = `${cnt(weekGoal)} เมล็ด/สัปดาห์`;

  const paint = (fillId, statusId, got, g, kg) => {
    const fill = document.getElementById(fillId), status = document.getElementById(statusId);
    if (!fill || !status) return;
    const pct = g > 0 ? Math.min(100, (got / g) * 100) : 0;
    fill.style.width = pct + '%';
    fill.classList.toggle('done', g > 0 && got >= g);
    const kgTxt = ` <span class="goal-kg">(~${fmt(kg)} กก.)</span>`;
    status.innerHTML = got >= g
      ? `เพาะแล้ว <b style="color:var(--primary)">${cnt(got)}</b> / ${cnt(g)} เมล็ด${kgTxt} · <b style="color:var(--primary)">ครบเป้าแล้ว 🎉</b>`
      : `เพาะแล้ว <b style="color:var(--primary)">${cnt(got)}</b> / ${cnt(g)} เมล็ด${kgTxt} · ขาดอีก <b style="color:var(--accent)">${cnt(g - got)}</b> เมล็ด`;
  };
  paint('seed-week-fill', 'seed-week-status', sumSeeds(inWeek), weekGoal, sumKg(inWeek));
  paint('seed-goal-fill', 'seed-goal-status', sumSeeds(inMonth), goal, sumKg(inMonth));

  // แบ่งเป้ารายคน + เทียบกับขั้นต่ำที่ต้องใช้ให้ได้ตามเป้า กก. (ดูว่าเผื่อไว้พอไหม)
  const planEl = document.getElementById('seed-goal-plan');
  if (planEl) {
    const st = vfSowerTargets();
    const need = vfSeedsNeeded();
    const spare = need > 0 ? Math.round((weekGoal / need - 1) * 100) : 0;
    const s = currentSeason();
    planEl.innerHTML = `👤 มาริโอ้ <b>${cnt(st['มาริโอ้'])}</b> · 애플 <b>${cnt(st['애플'])}</b> เมล็ด/สัปดาห์<br>
      <span>คาดได้ ~${fmt(vfKgFromSeeds(weekGoal))} กก./สัปดาห์ (${s.label}) · เป้าผลผลิต ${cnt(vfWeeklyTargetKg())} กก. ต้องใช้ขั้นต่ำ ${cnt(need)} เมล็ด</span>
      ${spare >= 0 ? `<b style="color:var(--primary)">→ เผื่อไว้ ${spare}%</b>` : `<b style="color:var(--danger)">→ ไม่พอ ขาด ${cnt(need - weekGoal)} เมล็ด</b>`}`;
  }
}

// ===== ตารางผลผลิตแต่ละฤดู (ฤดู / อัตรารอด / เมล็ดที่เพาะ / ได้กี่ กก. / เทียบเป้า) =====
function openSeasonTable() {
  renderSeasonTable();
  document.getElementById('season-modal').style.display = 'flex';
}
function closeSeasonTable() { document.getElementById('season-modal').style.display = 'none'; }
function renderSeasonTable() {
  const el = document.getElementById('season-table-body');
  if (!el) return;
  const t = vfTarget, now = vfSeasonKey();
  const cnt = n => n.toLocaleString('th-TH', { maximumFractionDigits: 0 });
  const seasons = [['hot', '☀️ หน้าร้อน', 'มี.ค.–พ.ค.'], ['rainy', '🌧️ หน้าฝน', 'มิ.ย.–ต.ค.'], ['cold', '❄️ หน้าหนาว', 'พ.ย.–ก.พ.']];
  const rows = seasons.map(([k, name, months]) => {
    const kg = vfKgFromSeeds(t.seedsPerWeek, k);
    const need = vfSeedsNeeded(t.weeklyKg, k);
    const spare = Math.round((t.seedsPerWeek / need - 1) * 100);
    const cls = spare >= VF_SPARE_GOAL ? 'ok' : spare >= 0 ? 'warn' : 'bad';
    const verdict = spare >= 0 ? `เผื่อ ${spare}%` : `ขาด ${cnt(need - t.seedsPerWeek)} เมล็ด`;
    return `<tr class="${k === now ? 'st-now' : ''}">
      <td><b>${name}</b><small>${months}${k === now ? ' · ตอนนี้' : ''}</small></td>
      <td>${getSurvivalRate(k)}%</td>
      <td>${cnt(t.seedsPerWeek)}</td>
      <td>~${cnt(kg)}</td>
      <td class="st-${cls}">${verdict}</td>
    </tr>`;
  }).join('');
  el.innerHTML = `
    <div class="text-sub" style="margin-bottom:8px">เพาะ <b>${cnt(t.seedsPerWeek)}</b> เมล็ด/สัปดาห์ (มาริโอ้ ${cnt(vfSowerTargets()['มาริโอ้'])} · 애플 ${cnt(vfSowerTargets()['애플'])}) · เป้าผลผลิต <b>${cnt(t.weeklyKg)} กก./สัปดาห์</b></div>
    <div class="season-table-wrap"><table class="season-table">
      <thead><tr><th>ฤดู</th><th>อัตรารอด</th><th>เมล็ดที่เพาะ</th><th>ได้ (กก.)</th><th>เทียบเป้า ${cnt(t.weeklyKg)} กก.</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="season-note">
      ผลผลิต = เมล็ด × อัตรารอด ÷ ต้นต่อกิโล (หน้าหนาว 10 ต้น/กก. · ฤดูอื่น 12 ต้น/กก.)<br>
      ควรเผื่อไว้อย่างน้อย ${VF_SPARE_GOAL}% กันโรค/แมลงระหว่างทาง ·
      <span class="st-ok">เขียว = เผื่อพอ</span> · <span class="st-warn">เหลือง = เผื่อน้อย</span> · <span class="st-bad">แดง = ไม่ถึงเป้า</span>
    </div>
    <button class="btn btn-outline btn-sm" style="width:100%;margin-top:10px" onclick="closeSeasonTable();openTargetEditor()">✏️ แก้ไขเป้าเพาะเมล็ด</button>`;
}

// ===== แก้ไขเป้าหมายรายสัปดาห์ =====
function openTargetEditor() {
  document.getElementById('target-seeds').value = vfTarget.seedsPerWeek;
  document.getElementById('target-mario').value = vfTarget.marioSeeds;
  document.getElementById('target-kg').value = vfTarget.weeklyKg;
  document.getElementById('target-ppp').value = vfTarget.plantsPerPlot;
  document.getElementById('target-reserve').value = vfTarget.reservePlots;
  previewTarget();
  document.getElementById('target-modal').style.display = 'flex';
}
function closeTargetEditor() { document.getElementById('target-modal').style.display = 'none'; }
function readTargetForm() {
  return {
    seedsPerWeek: parseInt(document.getElementById('target-seeds').value, 10) || 0,
    marioSeeds: parseInt(document.getElementById('target-mario').value, 10) || 0,
    weeklyKg: parseFloat(document.getElementById('target-kg').value) || 0,
    plantsPerPlot: parseInt(document.getElementById('target-ppp').value, 10) || 270,
    reservePlots: Math.max(0, parseInt(document.getElementById('target-reserve').value, 10) || 0)
  };
}
function previewTarget() {
  const t = readTargetForm();
  const el = document.getElementById('target-preview');
  if (!(t.seedsPerWeek > 0) || !(t.weeklyKg > 0)) { el.innerHTML = '<div class="text-sub">กรอกเป้าเพาะและเป้าผลผลิต</div>'; return; }
  if (t.marioSeeds > t.seedsPerWeek) { el.innerHTML = '<div class="text-sub" style="color:var(--danger)">มาริโอ้ต้องไม่เกินเป้าเพาะรวม</div>'; return; }
  const cnt = n => n.toLocaleString('th-TH', { maximumFractionDigits: 0 });
  const seasons = [['hot', '☀️ หน้าร้อน'], ['rainy', '🌧️ หน้าฝน'], ['cold', '❄️ หน้าหนาว']];
  const now = vfSeasonKey();
  const rows = seasons.map(([k, lbl]) => {
    const kg = vfKgFromSeeds(t.seedsPerWeek, k);
    const need = vfSeedsNeeded(t.weeklyKg, k);
    const spare = Math.round((t.seedsPerWeek / need - 1) * 100);
    return `<div class="tp-row ${k === now ? 'tp-now' : ''}"><span>${lbl}${k === now ? ' (ตอนนี้)' : ''}</span>
      <b class="${spare >= VF_SPARE_GOAL ? 'st-ok' : spare >= 0 ? 'st-warn' : 'st-bad'}">~${cnt(kg)} กก. · ${spare >= 0 ? 'เผื่อ ' + spare + '%' : 'ขาด ' + cnt(need - t.seedsPerWeek) + ' เมล็ด'}</b></div>`;
  }).join('');
  el.innerHTML = `<div class="target-preview">
    <div class="tp-row"><span>👤 มาริโอ้</span><b>${cnt(t.marioSeeds)} เมล็ด</b></div>
    <div class="tp-row"><span>👤 애플 (ที่เหลือ)</span><b>${cnt(t.seedsPerWeek - t.marioSeeds)} เมล็ด</b></div>
    <div class="tp-sub" style="margin-top:8px">ผลผลิตที่คาดได้/สัปดาห์ เทียบเป้า ${cnt(t.weeklyKg)} กก.</div>
    ${rows}
    <div class="tp-row"><span>🪴 ต้องปลูก/สัปดาห์</span><b>${vfPlotsPerWeek(t.weeklyKg)} แปลง</b></div>
    <div class="tp-row"><span>🌱 ต้นกล้าสำรองพร้อมลง</span><b>${cnt(t.reservePlots * t.plantsPerPlot)} ต้น (${t.reservePlots} แปลง)</b></div>
  </div>`;
}
async function saveTargetEditor() {
  const t = readTargetForm();
  if (!(t.seedsPerWeek > 0)) return showToast('กรุณาใส่เป้าเพาะ (เมล็ด/สัปดาห์)', 'error');
  if (!(t.weeklyKg > 0)) return showToast('กรุณาใส่เป้าผลผลิต (กก./สัปดาห์)', 'error');
  if (t.marioSeeds > t.seedsPerWeek) return showToast('มาริโอ้ต้องไม่เกินเป้าเพาะรวม', 'error');
  await vfSaveTarget(t);
  closeTargetEditor();
  showToast(`บันทึกเป้าเพาะ ${t.seedsPerWeek.toLocaleString('th-TH')} เมล็ด/สัปดาห์ แล้ว`);
  vfRefreshTargetViews();
  if (typeof renderNurseryCard === 'function') renderNurseryCard();
  const sw = document.getElementById('seed-sower')?.value;
  if (sw) checkSowerTarget(sw);
}

function initSeeds() {
  // Set default date to today
  document.getElementById('seed-date').value = new Date().vfDay();

  // Checkbox veg types — sync the visual .checked class from the real
  // checkbox state via its change event (clicking the wrapping <label>
  // toggles the input natively; listening to click here would double-fire).
  document.querySelectorAll('.veg-checkbox').forEach(item => {
    const cb = item.querySelector('input');
    cb.addEventListener('change', () => {
      item.classList.toggle('checked', cb.checked);
    });
  });

  // Weather radio — update survival rate display + recalculate
  document.querySelectorAll('input[name="weather"]').forEach(radio => {
    radio.addEventListener('change', () => {
      document.querySelectorAll('.weather-option').forEach(o => o.classList.remove('selected'));
      radio.closest('.weather-option').classList.add('selected');
      updateSeedCalc();
    });
  });

  // Seed count input
  document.getElementById('seed-count').addEventListener('input', updateSeedCalc);
  document.getElementById('seed-date').addEventListener('change', updateSeedCalc);

  renderSeedGoal();
  loadSeedBatches();

  // รายงานการเพาะรายคน — ตั้งค่าเริ่มต้น (มาริโอ้ · เดือนนี้)
  document.querySelectorAll('#sower-report-card .sower-chip').forEach(b => b.classList.toggle('active', b.dataset.sower === reportSowerName));
  reportRange('month');
}

// ===== เลือกคนเพาะ + เช็กเป้ารายสัปดาห์ =====
async function selectSower(name) {
  document.getElementById('seed-sower').value = name;
  document.querySelectorAll('#seed-sower-group .sower-chip').forEach(b =>
    b.classList.toggle('active', b.dataset.sower === name));
  await checkSowerTarget(name);
}

// นับจำนวนเมล็ดที่คนนี้เพาะในสัปดาห์ (weekOffset 0 = สัปดาห์นี้, -1 = อาทิตย์ที่แล้ว)
async function sowerWeekSeeds(name, weekOffset = 0) {
  const today = new Date().vfDay();
  const wd = new Date(today); const dow = (wd.getDay() + 6) % 7; wd.setDate(wd.getDate() - dow);
  const weekStart = addDays(wd.vfDay(), weekOffset * 7);
  const weekEnd = addDays(weekStart, 7);
  const raws = new Set(sowerRawNames(name));
  const { data } = await db.from('seed_batches').select('seed_count,seed_date,sower');
  return (data || [])
    .filter(b => raws.has(b.sower) && b.seed_date >= weekStart && b.seed_date < weekEnd)
    .reduce((s, b) => s + (parseInt(b.seed_count) || 0), 0);
}

async function checkSowerTarget(name) {
  const target = vfSowerTargets()[name] || 0;
  const thisWeek = await sowerWeekSeeds(name, 0);
  const lastWeek = await sowerWeekSeeds(name, -1);
  const lastShort = Math.max(0, target - lastWeek);           // อาทิตย์ที่แล้วขาดเท่าไหร่ → ต้องชดเชย
  const effTarget = target + lastShort;                       // ต้องเพาะสัปดาห์นี้ = เป้าปกติ + ชดเชย
  const need = Math.max(0, effTarget - thisWeek);
  const cnt = n => n.toLocaleString('th-TH');

  // แถบความคืบหน้าใต้ปุ่มเลือกชื่อ
  const prog = document.getElementById('sower-progress');
  if (prog) {
    let html = `${name} สัปดาห์นี้เพาะ <b>${cnt(thisWeek)}</b>/${cnt(target)} เมล็ด`;
    if (lastShort > 0) html += ` · <b style="color:var(--danger)">อาทิตย์ที่แล้วขาด ${cnt(lastShort)}</b> (ต้องชดเชย)`;
    html += need > 0 ? ` · <b style="color:var(--danger)">ต้องเพาะอีก ${cnt(need)}</b>` : ` · ครบแล้ว ✅`;
    prog.innerHTML = html;
  }

  // ยังไม่ครบ (รวมชดเชยอาทิตย์ที่แล้ว) → ป๊อปอัพแจ้งเตือนทันที
  if (need > 0) {
    const color = name === 'มาริโอ้' ? '#16A34A' : '#EAB308';   // สีประจำตัว: มาริโอ้เขียว · 애플เหลือง
    document.getElementById('sower-warn-body').innerHTML =
      `<div class="confirm-msg" style="margin-bottom:6px"><span class="sower-name-box" style="background:${color}">${name}</span> ${lastShort > 0 ? 'ต้องเพาะเพิ่ม (มีของค้างอาทิตย์ที่แล้ว)' : 'ยังเพาะไม่ครบเป้าสัปดาห์นี้'}</div>
       <div class="sower-warn-nums">
         <div>เป้าปกติ/สัปดาห์: <b>${cnt(target)}</b> เมล็ด</div>
         ${lastShort > 0 ? `<div>⏮️ อาทิตย์ที่แล้วเพาะ ${cnt(lastWeek)}/${cnt(target)} — ชดเชย <b style="color:var(--danger)">+${cnt(lastShort)}</b></div>
         <div>รวมต้องเพาะสัปดาห์นี้: <b>${cnt(effTarget)}</b> เมล็ด</div>` : ''}
         <div>สัปดาห์นี้เพาะแล้ว: <b>${cnt(thisWeek)}</b> เมล็ด</div>
         <div>ต้องเพาะเพิ่มอีก: <b style="color:var(--danger);font-size:16px">${cnt(need)}</b> เมล็ด</div>
       </div>
       <div style="color:var(--danger);font-weight:700;margin-top:8px">❗ เพาะให้ครบสัปดาห์นี้เพื่อแก้ให้ทันเวลา ไม่งั้นผักจะไม่พอส่ง</div>`;
    document.getElementById('sower-warn-modal').style.display = 'flex';
  }
}
function closeSowerWarn() { document.getElementById('sower-warn-modal').style.display = 'none'; }

// ===== ดูยอดการเพาะรายคน (เลือกชื่อ + ช่วงวันที่) =====
let reportSowerName = 'มาริโอ้';
function reportSower(name) {
  reportSowerName = name;
  document.querySelectorAll('#sower-report-card .sower-chip').forEach(b => b.classList.toggle('active', b.dataset.sower === name));
  renderSowerReport();
}
function reportRange(period) {
  const today = new Date().vfDay();
  let from = '';
  if (period === 'week') { const wd = new Date(today); const dow = (wd.getDay() + 6) % 7; wd.setDate(wd.getDate() - dow); from = wd.vfDay(); }
  else if (period === 'month') { from = today.slice(0, 8) + '01'; }
  document.getElementById('report-from').value = from;
  document.getElementById('report-to').value = period === 'all' ? '' : today;
  renderSowerReport();
}
async function renderSowerReport() {
  const el = document.getElementById('sower-report-result');
  if (!el) return;
  const from = document.getElementById('report-from').value;
  const to = document.getElementById('report-to').value;
  const raws = new Set(sowerRawNames(reportSowerName));
  const { data } = await db.from('seed_batches').select('seed_count,seed_date,estimated_kg,sower').order('seed_date', { ascending: false });
  let rows = (data || []).filter(b => raws.has(b.sower));
  if (from) rows = rows.filter(b => b.seed_date >= from);
  if (to) rows = rows.filter(b => b.seed_date <= to);
  const cnt = n => n.toLocaleString('th-TH');
  const seeds = rows.reduce((s, b) => s + (parseInt(b.seed_count) || 0), 0);
  const kg = rows.reduce((s, b) => s + parseFloat(b.estimated_kg || 0), 0);
  el.innerHTML =
    `<div class="report-summary">
       <div><span>${cnt(rows.length)}</span>รอบ</div>
       <div><span>${cnt(seeds)}</span>เมล็ด</div>
       <div><span>~${kg.toLocaleString('th-TH', { maximumFractionDigits: 1 })}</span>กก. คาด</div>
     </div>` +
    (rows.length
      ? `<div class="report-list">${rows.slice(0, 30).map(b => `<div class="report-item"><span>${formatDateTH(b.seed_date)}</span><b>${cnt(parseInt(b.seed_count) || 0)} เมล็ด</b></div>`).join('')}</div>`
      : '<div class="text-sub" style="text-align:center;padding:12px">ไม่มีการเพาะในช่วงนี้</div>');
}

function updateSeedCalc() {
  const count = parseInt(document.getElementById('seed-count').value) || 0;
  const weather = document.querySelector('input[name="weather"]:checked')?.value || 'hot';
  const dateVal = document.getElementById('seed-date').value;

  const survivalRate = getSurvivalRate(weather);
  const estKg = calcEstimatedKg(count, weather, survivalRate);
  const harvestDate = dateVal ? addDays(dateVal, 45) : '-';

  document.getElementById('seed-survival-preview').textContent = survivalRate + '%';
  document.getElementById('seed-kg-preview').textContent = estKg + ' kg';
  document.getElementById('seed-harvest-preview').textContent = dateVal ? formatDateTH(harvestDate) : '-';
  document.getElementById('seed-harvest-date').value = dateVal ? harvestDate : '';
}

async function saveSeedBatch() {
  const dateVal = document.getElementById('seed-date').value;
  const countVal = parseInt(document.getElementById('seed-count').value);
  const weather = document.querySelector('input[name="weather"]:checked')?.value;
  const notes = document.getElementById('seed-notes').value;
  const sower = document.getElementById('seed-sower').value.trim();

  // Veg types
  const vegTypes = [];
  document.querySelectorAll('.veg-checkbox input:checked').forEach(cb => vegTypes.push(cb.value));

  // Validate
  if (!dateVal) return showToast('กรุณาระบุวันที่เพาะเมล็ด', 'error');
  if (!vegTypes.length) return showToast('กรุณาเลือกชนิดผักอย่างน้อย 1 ชนิด', 'error');
  if (!countVal || countVal < 1) return showToast('กรุณาระบุจำนวนเมล็ด', 'error');
  if (!weather) return showToast('กรุณาเลือกสภาพอากาศ', 'error');

  const survivalRate = getSurvivalRate(weather);
  const estKg = calcEstimatedKg(countVal, weather, survivalRate);
  const harvestDate = addDays(dateVal, 45);

  const payload = {
    seed_date: dateVal,
    vegetable_types: vegTypes,
    seed_count: countVal,
    weather_condition: weather,
    survival_rate: survivalRate,
    estimated_kg: parseFloat(estKg),
    harvest_date: harvestDate,
    sower: sower || null,
    notes
  };

  setLoading(true);
  try {
    if (editSeedId) {
      const { error } = await db.from('seed_batches').update(payload).eq('id', editSeedId);
      if (error) throw error;
      showToast('แก้ไขข้อมูลสำเร็จ');
      editSeedId = null;
    } else {
      const { error } = await db.from('seed_batches').insert(payload);
      if (error) throw error;
      showToast('บันทึกรอบเพาะเมล็ดสำเร็จ');

      // Log to calendar
      await db.from('calendar_activities').insert({
        activity_date: dateVal,
        activity_type: 'seeding',
        summary: `เพาะเมล็ด ${vegTypes.join(', ')} ${countVal} เมล็ด`
      });
    }
    resetSeedForm();
    loadSeedBatches();
  } catch (err) {
    console.error(err);
    showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
  } finally {
    setLoading(false);
  }
}

function resetSeedForm() {
  editSeedId = null;
  document.getElementById('seed-date').value = new Date().vfDay();
  document.getElementById('seed-count').value = '';
  document.getElementById('seed-sower').value = '';
  document.querySelectorAll('#seed-sower-group .sower-chip').forEach(b => b.classList.remove('active'));
  document.getElementById('sower-progress').innerHTML = '';
  document.getElementById('seed-notes').value = '';
  document.getElementById('seed-harvest-date').value = '';
  document.querySelectorAll('.veg-checkbox').forEach(i => { i.classList.remove('checked'); i.querySelector('input').checked = false; });
  document.querySelectorAll('input[name="weather"]').forEach(r => r.checked = false);
  document.querySelectorAll('.weather-option').forEach(o => o.classList.remove('selected'));
  document.getElementById('seed-survival-preview').textContent = '-';
  document.getElementById('seed-kg-preview').textContent = '-';
  document.getElementById('seed-harvest-preview').textContent = '-';
  document.getElementById('seed-save-btn').textContent = 'บันทึกรอบเพาะเมล็ด';
}

async function loadSeedBatches() {
  const { data: batches, error } = await db
    .from('seed_batches')
    .select('*')
    .order('seed_date', { ascending: false });

  const list = document.getElementById('seed-history-list');
  if (!batches || !batches.length) {
    list.innerHTML = '<div class="empty-state">ยังไม่มีข้อมูล</div>';
    renderSeedGoal();
    return;
  }

  const weatherLabel = { hot: '☀️ ร้อน', rainy: '🌧️ ฝน/แดด', cold: '❄️ หนาว' };
  const vegName = VF_VEG;

  list.innerHTML = batches.map(b => `
    <div class="seed-hist-card">
      <div class="shc-top">
        <div class="shc-veg">🌱 ${(b.vegetable_types || []).map(v => vegName[v] || v).join(', ')}</div>
        <div class="shc-actions">
          <button class="btn btn-outline btn-sm" onclick="editSeedBatch('${b.id}')">แก้ไข</button>
          <button class="btn btn-danger btn-sm" onclick="deleteSeedBatch('${b.id}')">ลบ</button>
        </div>
      </div>
      <div class="shc-meta">${formatDateTH(b.seed_date)} · ${weatherLabel[b.weather_condition] || b.weather_condition} · ${b.seed_count} เมล็ด · รอด ${b.survival_rate}%${b.sower ? ` · 👤 ${sowerName(b.sower)}` : ''}</div>
      <div class="shc-result">คาดได้ <b>${b.estimated_kg} kg</b> · เก็บ ${formatDateTH(b.harvest_date)}</div>
    </div>`).join('');

  renderSeedGoal();
}

async function editSeedBatch(id) {
  const { data: b } = await db.from('seed_batches').select('*').eq('id', id).single();
  if (!b) return;

  editSeedId = id;
  document.getElementById('seed-date').value = b.seed_date;
  document.getElementById('seed-count').value = b.seed_count;
  document.getElementById('seed-sower').value = sowerName(b.sower);
  document.querySelectorAll('#seed-sower-group .sower-chip').forEach(x => x.classList.toggle('active', x.dataset.sower === sowerName(b.sower)));
  document.getElementById('seed-notes').value = b.notes || '';

  // veg types
  document.querySelectorAll('.veg-checkbox').forEach(item => {
    const val = item.querySelector('input').value;
    if (b.vegetable_types?.includes(val)) {
      item.classList.add('checked');
      item.querySelector('input').checked = true;
    } else {
      item.classList.remove('checked');
      item.querySelector('input').checked = false;
    }
  });

  // weather
  const weatherRadio = document.querySelector(`input[name="weather"][value="${b.weather_condition}"]`);
  if (weatherRadio) {
    weatherRadio.checked = true;
    weatherRadio.closest('.weather-option').classList.add('selected');
  }

  updateSeedCalc();
  document.getElementById('seed-save-btn').textContent = 'บันทึกการแก้ไข';
  document.getElementById('seed-form-section').scrollIntoView({ behavior: 'smooth' });
}

async function deleteSeedBatch(id) {
  if (!(await vfConfirm('ลบรายการนี้ใช่ไหม?', { okLabel: 'ลบ' }))) return;
  setLoading(true);
  try {
    // เก็บข้อมูลไว้ก่อนลบ เผื่อกดย้อนกลับ (เผลอลบผิด)
    const { data: prev } = await db.from('seed_batches').select('*').eq('id', id).single();
    // ปลดการอ้างอิงจากแปลงก่อน (กัน foreign-key ของ plots.seed_batch_id)
    await db.from('plots').update({ seed_batch_id: null }).eq('seed_batch_id', id);
    const { error } = await db.from('seed_batches').delete().eq('id', id);
    if (error) throw error;
    loadSeedBatches();
    // ปุ่มย้อนกลับ: นำรายการที่เพิ่งลบกลับมา
    if (prev) {
      vfOfferUndo('ลบรอบเพาะแล้ว', async () => {
        const { id: _drop, created_at: _c, updated_at: _u, ...restore } = prev;
        await db.from('seed_batches').insert(restore);
        loadSeedBatches();
      });
    } else {
      showToast('ลบแล้ว');
    }
  } catch (err) {
    showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    console.error(err);
  } finally {
    setLoading(false);
  }
}

// ===== ย้อนดูการเพาะรายสัปดาห์ + ผักจะออกกี่โล (รายสัปดาห์/รายเดือน) =====
// สัปดาห์ = จันทร์–อาทิตย์ · กก. ที่คาดได้มาจาก estimated_kg ของแต่ละรอบเพาะ (คิดอัตรารอดตามฤดูแล้ว)
// วันที่ผักออก = harvest_date ของรอบเพาะ (วันเพาะ + 45 วัน)
let seedWeekTab = 'past';
let seedWeekCount = 12;
let seedWeekRows = [];
let seedWeekLosses = [];

function swISO(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function swAdd(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return swISO(d); }
function swMonday(iso) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return swISO(d); }
function swShort(iso) { return new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }); }
function swRange(ws) { return `${swShort(ws)} – ${swShort(swAdd(ws, 6))}`; }
function swMonthLabel(ym) { return new Date(ym + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }); }

async function openSeedWeekly() {
  seedWeekCount = 12;
  document.getElementById('seedweek-modal').style.display = 'flex';
  document.getElementById('seedweek-body').innerHTML = '<div class="text-sub" style="text-align:center;padding:20px">กำลังโหลด...</div>';
  const [{ data }, lossR] = await Promise.all([
    db.from('seed_batches').select('seed_date,seed_count,estimated_kg,harvest_date,sower'),
    db.from('crop_losses').select('kg_lost,expected_harvest')
  ]);
  seedWeekRows = data || [];
  seedWeekLosses = (lossR && !lossR.error && lossR.data) || [];   // ผักเสีย → หักออกจากพยากรณ์ผักออก
  setSeedWeekTab(seedWeekTab);
}
function closeSeedWeekly() { document.getElementById('seedweek-modal').style.display = 'none'; }
function setSeedWeekTab(tab) {
  seedWeekTab = tab;
  document.querySelectorAll('#seedweek-modal .sw-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'past') renderSeedWeekPast(); else renderSeedYield();
}
function seedWeekMore() { seedWeekCount += 12; renderSeedWeekPast(); }

// แท็บ 1: ย้อนดูว่าแต่ละสัปดาห์เพาะไปเท่าไหร่
function renderSeedWeekPast() {
  const el = document.getElementById('seedweek-body');
  const cnt = n => Math.round(n).toLocaleString('th-TH');
  const kgF = n => n.toLocaleString('th-TH', { maximumFractionDigits: 1 });
  const thisMon = swMonday(swISO(new Date()));
  const target = vfSeedsPerWeek();
  const byWeek = {};
  seedWeekRows.forEach(b => {
    if (!b.seed_date) return;
    const ws = swMonday(b.seed_date);
    const w = byWeek[ws] = byWeek[ws] || { seeds: 0, kg: 0, mario: 0, apple: 0, other: 0, hMin: null, hMax: null };
    const n = parseInt(b.seed_count) || 0;
    w.seeds += n; w.kg += parseFloat(b.estimated_kg) || 0;
    const who = sowerName(b.sower);
    if (who === 'มาริโอ้') w.mario += n; else if (who === '애플') w.apple += n; else w.other += n;
    const h = b.harvest_date || addDays(b.seed_date, 45);
    if (!w.hMin || h < w.hMin) w.hMin = h;
    if (!w.hMax || h > w.hMax) w.hMax = h;
  });

  // สรุปเฉลี่ย 4 สัปดาห์ที่ผ่านมา (ไม่รวมสัปดาห์นี้ที่ยังไม่จบ)
  const last4 = [1, 2, 3, 4].map(i => byWeek[swAdd(thisMon, -7 * i)] || { seeds: 0, kg: 0 });
  const avgSeeds = last4.reduce((s, w) => s + w.seeds, 0) / 4;
  const avgKg = last4.reduce((s, w) => s + w.kg, 0) / 4;
  const metWeeks = last4.filter(w => w.seeds >= target).length;

  let rows = '';
  for (let i = 0; i < seedWeekCount; i++) {
    const ws = swAdd(thisMon, -7 * i);
    const w = byWeek[ws] || { seeds: 0, kg: 0, mario: 0, apple: 0, other: 0 };
    const pct = target > 0 ? Math.min(100, w.seeds / target * 100) : 0;
    const ok = w.seeds >= target;
    const status = ok ? `<span class="sw-pill ok">ครบเป้า</span>`
      : i === 0 ? `<span class="sw-pill now">ขาด ${cnt(target - w.seeds)}</span>`
      : `<span class="sw-pill bad">ขาด ${cnt(target - w.seeds)}</span>`;
    rows += `<div class="sw-row ${i === 0 ? 'current' : ''}">
      <div class="sw-top"><b>${swRange(ws)}</b>${i === 0 ? '<span class="sw-now">สัปดาห์นี้</span>' : ''}${status}</div>
      <div class="sw-nums"><span><b>${cnt(w.seeds)}</b> / ${cnt(target)} เมล็ด</span><span>คาดได้ <b>~${kgF(w.kg)} กก.</b></span></div>
      <div class="goal-bar sw-bar"><div class="goal-bar-fill ${ok ? 'done' : ''}" style="width:${pct}%"></div></div>
      <div class="sw-meta">${w.seeds
        ? `👤 มาริโอ้ ${cnt(w.mario)} · 애플 ${cnt(w.apple)}${w.other ? ` · อื่นๆ ${cnt(w.other)}` : ''} · 🥬 ผักออกราว ${w.hMin === w.hMax ? swShort(w.hMin) : `${swShort(w.hMin)}–${swShort(w.hMax)}`}`
        : '<span style="color:var(--danger)">ไม่ได้เพาะในสัปดาห์นี้</span>'}</div>
    </div>`;
  }

  // สรุปรายเดือน (6 เดือนล่าสุด) ตามวันเพาะ
  const byMonth = {};
  seedWeekRows.forEach(b => {
    if (!b.seed_date) return;
    const ym = b.seed_date.slice(0, 7);
    const m = byMonth[ym] = byMonth[ym] || { seeds: 0, kg: 0 };
    m.seeds += parseInt(b.seed_count) || 0; m.kg += parseFloat(b.estimated_kg) || 0;
  });
  const now = new Date();
  const months = [0, 1, 2, 3, 4, 5].map(i => swISO(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7));
  const monthRows = months.map(ym => {
    const m = byMonth[ym] || { seeds: 0, kg: 0 };
    return `<tr><td>${swMonthLabel(ym)}</td><td>${cnt(m.seeds)}</td><td>~${kgF(m.kg)}</td></tr>`;
  }).join('');

  el.innerHTML = `
    <div class="sw-summary">
      <div><span>เฉลี่ย 4 สัปดาห์ที่ผ่านมา</span><b>${cnt(avgSeeds)} เมล็ด/สัปดาห์</b></div>
      <div><span>คาดได้เฉลี่ย</span><b>~${kgF(avgKg)} กก./สัปดาห์</b></div>
      <div><span>ครบเป้า</span><b>${metWeeks}/4 สัปดาห์</b></div>
    </div>
    ${rows}
    <button class="btn btn-outline btn-sm" style="width:100%;margin:4px 0 14px" onclick="seedWeekMore()">⬇️ ดูย้อนหลังเพิ่มอีก 12 สัปดาห์</button>
    <div class="sw-h">📆 สรุปรายเดือน (ตามวันเพาะ)</div>
    <div class="season-table-wrap"><table class="season-table sw-table">
      <thead><tr><th>เดือน</th><th>เพาะ (เมล็ด)</th><th>คาดได้ (กก.)</th></tr></thead>
      <tbody>${monthRows}</tbody></table></div>`;
}

// แท็บ 2: ผักจะออกกี่โล (ตามวันเก็บของรอบเพาะ) — 8 สัปดาห์ข้างหน้า + 3 เดือน
function renderSeedYield() {
  const el = document.getElementById('seedweek-body');
  const kgF = n => n.toLocaleString('th-TH', { maximumFractionDigits: 1 });
  const thisMon = swMonday(swISO(new Date()));
  const goalW = vfWeeklyTargetKg();
  const harvestOf = b => b.harvest_date || (b.seed_date ? addDays(b.seed_date, 45) : null);
  const lostIn = (from, toExcl) => seedWeekLosses.reduce((s, l) =>
    (l.expected_harvest && l.expected_harvest >= from && l.expected_harvest < toExcl) ? s + (parseFloat(l.kg_lost) || 0) : s, 0);
  const kgIn = (from, toExcl) => Math.max(0, seedWeekRows.reduce((s, b) => {
    const h = harvestOf(b);
    return (h && h >= from && h < toExcl) ? s + (parseFloat(b.estimated_kg) || 0) : s;
  }, 0) - lostIn(from, toExcl));

  const weeks = [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
    const ws = swAdd(thisMon, 7 * i);
    return { ws, kg: kgIn(ws, swAdd(ws, 7)) };
  });
  const total8 = weeks.reduce((s, w) => s + w.kg, 0);
  const shortWeeks = weeks.filter(w => w.kg < goalW).length;

  const weekRows = weeks.map((w, i) => {
    const pct = goalW > 0 ? Math.min(100, w.kg / goalW * 100) : 0;
    const ok = w.kg >= goalW;
    return `<div class="sw-row ${i === 0 ? 'current' : ''}">
      <div class="sw-top"><b>${swRange(w.ws)}</b>${i === 0 ? '<span class="sw-now">สัปดาห์นี้</span>' : i === 1 ? '<span class="sw-now soft">สัปดาห์หน้า</span>' : ''}
        <span class="sw-pill ${ok ? 'ok' : 'bad'}">${ok ? `เหลือ ${kgF(w.kg - goalW)} กก.` : `ขาด ${kgF(goalW - w.kg)} กก.`}</span></div>
      <div class="sw-nums"><span>ผักออก <b>~${kgF(w.kg)} กก.</b></span><span>เป้า ${kgF(goalW)} กก.</span></div>
      <div class="goal-bar sw-bar"><div class="goal-bar-fill ${ok ? 'done' : ''}" style="width:${pct}%"></div></div>
    </div>`;
  }).join('');

  const now = new Date();
  const monthRows = [0, 1, 2].map(i => {
    const start = swISO(new Date(now.getFullYear(), now.getMonth() + i, 1));
    const next = swISO(new Date(now.getFullYear(), now.getMonth() + i + 1, 1));
    const kg = kgIn(start, next), goalM = goalW * 4;
    return `<tr><td>${swMonthLabel(start.slice(0, 7))}</td><td><b>~${kgF(kg)}</b></td><td>${kgF(goalM)}</td>
      <td class="${kg >= goalM ? 'st-ok' : 'st-bad'}">${kg >= goalM ? `เหลือ ${kgF(kg - goalM)}` : `ขาด ${kgF(goalM - kg)}`}</td></tr>`;
  }).join('');

  el.innerHTML = `
    <div class="sw-summary">
      <div><span>8 สัปดาห์ข้างหน้า ผักออกรวม</span><b>~${kgF(total8)} กก.</b></div>
      <div><span>เฉลี่ย</span><b>~${kgF(total8 / 8)} กก./สัปดาห์</b></div>
      <div><span>สัปดาห์ที่ไม่ถึงเป้า</span><b style="color:${shortWeeks ? 'var(--danger)' : 'var(--primary)'}">${shortWeeks}/8</b></div>
    </div>
    <div class="sw-h">🥬 ผักจะออกรายสัปดาห์</div>
    ${weekRows}
    <div class="sw-h">📆 ผักจะออกรายเดือน</div>
    <div class="season-table-wrap"><table class="season-table sw-table">
      <thead><tr><th>เดือน</th><th>ผักออก (กก.)</th><th>เป้า (กก.)</th><th>เทียบเป้า</th></tr></thead>
      <tbody>${monthRows}</tbody></table></div>
    <div class="season-note">คำนวณจากรอบเพาะที่บันทึกไว้: ผักออก ≈ วันเพาะ + 45 วัน · กก. คิดอัตรารอดตามฤดูแล้ว · หักผักที่บันทึกว่าเสียแล้ว${(() => { const t = lostIn(thisMon, swAdd(thisMon, 56)); return t ? ` (8 สัปดาห์นี้ −${kgF(t)} กก.)` : ''; })()} · เป็นค่าประมาณ ของจริงขึ้นกับโรค/แมลง/อากาศ</div>`;
}
