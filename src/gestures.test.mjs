import { classifyPose, createGestureMachine, applyMirrorX, palmCenter, handSize, HOLD_MS, COOLDOWN_MS, ROT_PER_W } from './gestures.mjs';
const firstToggle = (r) => r.events[0]?.t;

function pt(x, y) { return { x, y, z: 0 }; }

export function makeHand({ x = 0.5, y = 0.7, pose = 'open', scale = 0.22, jitter = 0, gap = 0.05 } = {}) {
  const j = () => (Math.random() - 0.5) * 2 * jitter;
  const lm = Array.from({ length: 21 }, () => pt(x, y));
  lm[0] = pt(x, y);
  const palm = scale * 0.85;
  const mcpY = y - palm;
  const xs = { 5: -0.22, 9: -0.02, 13: 0.16, 17: 0.34 };
  const fingers = [
    { mcp: 5, pip: 6, dip: 7, tip: 8 },
    { mcp: 9, pip: 10, dip: 11, tip: 12 },
    { mcp: 13, pip: 14, dip: 15, tip: 16 },
    { mcp: 17, pip: 18, dip: 19, tip: 20 },
  ];
  const curlSet = pose === 'open' ? [false, false, false, false]
    : pose === 'index' || pose === 'pinch' ? [false, true, true, true]
    : pose === 'v' ? [false, false, true, true]
    : pose === 'fist3' ? [true, true, true, false] // 三指捲、小指略伸
    : pose === 'half' ? [true, true, false, false]
    : [true, true, true, true]; // fist
  fingers.forEach((f, i) => {
    const bx = x + xs[f.mcp] * scale;
    lm[f.mcp] = pt(bx, mcpY);
    if (curlSet[i]) {
      lm[f.pip] = pt(bx, mcpY + palm * 0.25);
      lm[f.dip] = pt(bx, mcpY + palm * 0.4);
      lm[f.tip] = pt(bx, mcpY + palm * 0.55);
    } else {
      const len = scale * 1.05;
      lm[f.pip] = pt(bx, mcpY - len * 0.35);
      lm[f.dip] = pt(bx, mcpY - len * 0.65);
      lm[f.tip] = pt(bx, mcpY - len);
    }
  });
  if (pose === 'open') {
    lm[1] = pt(x - scale * 0.15, y - palm * 0.3);
    lm[2] = pt(x - scale * 0.35, y - palm * 0.55);
    lm[3] = pt(x - scale * 0.52, y - palm * 0.85);
    lm[4] = pt(x - scale * 0.72, y - palm * 1.15);
  } else if (pose === 'pinch') {
    // 拇指尖離食指尖 gap × 手掌大小（往左下）
    const ix = lm[8].x, iy = lm[8].y;
    const hs = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y);
    const tx = ix - gap * hs * 0.8, ty = iy + gap * hs * 0.6;
    lm[1] = pt(x - scale * 0.18, y - palm * 0.25);
    lm[2] = pt(x - scale * 0.28, mcpY - scale * 0.15);
    lm[3] = pt((lm[2].x + tx) / 2, (lm[2].y + ty) / 2);
    lm[4] = pt(tx, ty);
  } else if (pose === 'index' || pose === 'v') {
    lm[1] = pt(x - scale * 0.1, y - palm * 0.3);
    lm[2] = pt(x - scale * 0.16, mcpY + palm * 0.05);
    lm[3] = pt(x - scale * 0.12, mcpY + palm * 0.2);
    lm[4] = pt(x - scale * 0.06, mcpY + palm * 0.3);
  } else {
    // 握拳：拇指可貼在側面（真實握拳常這樣，不可因此排除）
    lm[1] = pt(x - scale * 0.08, y - palm * 0.35);
    lm[2] = pt(x - scale * 0.18, mcpY + palm * 0.05);
    lm[3] = pt(x - scale * 0.2, mcpY + palm * 0.2);
    lm[4] = pt(x - scale * 0.14, mcpY + palm * 0.35);
  }
  if (jitter) {
    for (const p of lm) { p.x += j(); p.y += j(); }
  }
  return lm;
}

/** 依序餵手勢，模擬偵測 fps 與 60fps 畫面 tick。step: {pose,x,y,gap,frames|ms,jitter,lost,score,scale} */
function run(seq, { mirrored = true, fps = 30, zoom0 = 1 } = {}) {
  const g = createGestureMachine();
  let yaw = 0, pitch = 0, zoom = zoom0, panX = 0, panY = 0, maxCharge = 0, now = 1000;
  const events = [], statuses = [], trace = [];
  const dt = 1000 / fps;
  for (const step of seq) {
    const n = step.frames ?? Math.round((step.ms ?? 0) / dt);
    for (let i = 0; i < n; i++) {
      now += dt;
      const f = (v, d) => (typeof v === 'function' ? v(i, n) : (v ?? d));
      const lm = step.lost ? null : makeHand({ x: f(step.x, 0.5), y: f(step.y, 0.6), pose: step.pose, gap: f(step.gap, 0.05), jitter: step.jitter || 0, scale: step.scale ?? 0.22 });
      const r = g.update({ now, landmarks: lm, mirrored, zoom, clampZ: (z) => Math.max(0.3, Math.min(4, z)), score: step.score ?? 1 });
      if (r.zoomSet != null) zoom = r.zoomSet;
      panX += r.dPanX; panY += r.dPanY;
      maxCharge = Math.max(maxCharge, r.charge || 0);
      statuses.push(r.status);
      for (let k = 0, m = Math.max(1, Math.round(dt / (1000 / 60))); k < m; k++) { const tr = g.tick(); yaw += tr.dYaw; pitch += tr.dPitch; }
      if (r.triggered) events.push({ type: r.triggered, t: (now - 1000) / 1000 });
      trace.push({ t: now - 1000, yaw, panX, zoom, s: r.status });
    }
  }
  return { yaw, pitch, zoom, panX, panY, maxCharge, events, statuses, trace };
}

const results = [];
const pass = (n, m = '') => { results.push({ n, ok: true, m }); console.log('PASS', n, m); };
const fail = (n, m) => { results.push({ n, ok: false, m }); console.error('FAIL', n, m); };
const check = (n, cond, m) => (cond ? pass(n, m) : fail(n, m));
const f3 = (v) => (+v).toFixed(3);
const still = (pose, ms, extra = {}) => ({ pose, ms, x: 0.5, y: 0.6, ...extra });
const move = (pose, ms, x0, x1, y0 = 0.6, y1 = 0.6, extra = {}) => ({ pose, ms, x: (i, n) => x0 + (x1 - x0) * (i / Math.max(1, n - 1)), y: (i, n) => y0 + (y1 - y0) * (i / Math.max(1, n - 1)), ...extra });

// ==== 姿勢 ====
for (const [pose, want] of [['open', 'open'], ['fist', 'fist'], ['fist3', 'fist'], ['index', 'index'], ['v', 'v'], ['pinch', 'pinch'], ['half', 'none']]) {
  const c = classifyPose(makeHand({ pose }));
  check(`classify-${pose}`, c.g === want, `→ ${c.g} pinchD=${c.pinchD.toFixed(2)}`);
}
check('classify-pinch-spread-is-not-pinch', classifyPose(makeHand({ pose: 'pinch', gap: 0.6 })).g !== 'pinch', classifyPose(makeHand({ pose: 'pinch', gap: 0.6 })).g);

// ==== 手放著不動＝模型不動（含抖動）====
for (const pose of ['open', 'fist', 'v', 'index', 'pinch', 'half']) {
  const r = run([still(pose, 3000, { jitter: 0.003, x: 0.5 })]);
  const moved = Math.abs(r.yaw) + Math.abs(r.pitch) + Math.abs(r.panX) + Math.abs(r.panY) + Math.abs(r.zoom - 1);
  const toggles = r.events.length;
  const okEv = pose === 'open' ? toggles === 1 : toggles === 0;
  check(`still-${pose}-no-motion`, moved < 1e-9 && okEv, `抖動 ±0.003、3 秒：yaw=${f3(r.yaw)} pan=${f3(r.panX)} zoom=${f3(r.zoom)} 觸發=${toggles}`);
}

// ==== ✊ 握拳旋轉 ====
{
  // 前鏡頭（鏡像）：手往畫面左＝原始 x 變大
  const L = run([still('fist', 400, { x: 0.35 }), move('fist', 800, 0.35, 0.65)]);
  const R = run([still('fist', 400, { x: 0.65 }), move('fist', 800, 0.65, 0.35)]);
  check('fist-left-turns-left-front', L.yaw < -0.6 && R.yaw > 0.6, `畫面左 yaw=${f3(L.yaw)}、畫面右 yaw=${f3(R.yaw)}（手移 0.30 → 理想 ±${f3(0.3 * ROT_PER_W)}）`);
  check('fist-rotate-only', Math.abs(L.panX) < 1e-9 && L.zoom === 1 && !L.events.length, `pan=${L.panX} zoom=${L.zoom}`);
  const rl = run([still('fist', 400, { x: 0.65 }), move('fist', 800, 0.65, 0.35)], { mirrored: false });
  check('fist-left-turns-left-rear', rl.yaw < -0.6, `後鏡頭畫面左 yaw=${f3(rl.yaw)}`);
  const up = run([still('fist', 400, { y: 0.7 }), move('fist', 800, 0.5, 0.5, 0.7, 0.4)]);
  check('fist-up-tilts', up.pitch < -0.3 && Math.abs(up.yaw) < 0.05, `手往上 pitch=${f3(up.pitch)} yaw=${f3(up.yaw)}`);
  // 抓住要 150 ms 穩定＋100 ms 定錨：握拳一出現就移動，前 250 ms 不動
  const g = run([move('fist', 240, 0.3, 0.5)]);
  check('fist-grab-delay', Math.abs(g.yaw) < 1e-9, `0.24 秒內 yaw=${f3(g.yaw)}`);
  const g2 = run([move('fist', 700, 0.3, 0.6)]);
  const t1 = g2.trace.find((e) => Math.abs(e.yaw) > 1e-6);
  check('fist-grab-starts', t1 && t1.t >= 250 && t1.t <= 380, `開始轉的時間 ${t1 ? t1.t.toFixed(0) : '-'} ms`);
  // 握拳停住不做事（不收合、不切換）
  const h = run([still('fist', 3000, {})]);
  check('fist-hold-does-nothing', !h.events.length && Math.abs(h.yaw) < 1e-9, `events=${h.events.length}`);
}
// 放開：張開手＝放開，模型停在原地；沒有慣性；放開時張手帶動的位移被倒回
{
  const r = run([still('fist', 400, { x: 0.35 }), move('fist', 600, 0.35, 0.6), still('fist', 200, { x: 0.6 })]);
  const before = r.yaw;
  const r2 = run([still('fist', 400, { x: 0.35 }), move('fist', 600, 0.35, 0.6), still('fist', 200, { x: 0.6 }),
    move('open', 150, 0.6, 0.68), still('open', 1000, { x: 0.68 })]);
  check('release-model-stays', Math.abs(r2.yaw - before) < 0.02, `放開前 yaw=${f3(before)}、張手（手掌再移 0.08）並停 1 秒後 yaw=${f3(r2.yaw)}`);
  const lost = run([still('fist', 400, { x: 0.35 }), move('fist', 600, 0.35, 0.6), { lost: true, frames: 30 }]);
  const lt = lost.trace;
  check('hand-lost-no-inertia', Math.abs(lt[lt.length - 1].yaw - lt[lt.length - 25].yaw) < 1e-9, `手離開後 yaw 不再變（${f3(lt[lt.length - 1].yaw)}）`);
  // 單幀誤判（一幀 open）不會放開
  const glitch = run([still('fist', 400, { x: 0.35 }), move('fist', 300, 0.35, 0.45), still('open', 0, { frames: 1, x: 0.45 }), move('fist', 300, 0.45, 0.55)]);
  check('one-frame-glitch-keeps-grab', glitch.yaw < -0.35, `yaw=${f3(glitch.yaw)}（連續握拳 0.20 → 理想 ${f3(-0.2 * ROT_PER_W)} 扣死區）`);
}

// ==== 🤏 捏住後張開／靠近＝縮放 ====
{
  const zin = run([still('pinch', 400, { gap: 0.15 }), { pose: 'pinch', ms: 600, gap: (i, n) => 0.15 + 0.75 * (i / (n - 1)) }, still('pinch', 200, { gap: 0.9 })]);
  check('pinch-spread-zooms-in', zin.zoom > 2, `捏住後張開到 0.9：zoom=${f3(zin.zoom)}`);
  const zout = run([still('pinch', 400, { gap: 0.22 }), { pose: 'pinch', ms: 500, gap: (i, n) => 0.22 - 0.2 * (i / (n - 1)) }, still('pinch', 200, { gap: 0.02 })]);
  check('pinch-close-zooms-out', zout.zoom < 0.7, `捏緊到 0.02：zoom=${f3(zout.zoom)}`);
  check('pinch-zoom-only', Math.abs(zin.yaw) < 1e-9 && Math.abs(zin.panX) < 1e-9, `yaw=${zin.yaw} pan=${zin.panX}`);
  // 沒先捏住：直接張開的拇指食指（像 L）移動距離不縮放
  const noEngage = run([{ pose: 'pinch', ms: 1000, gap: (i, n) => 0.5 + 0.4 * (i / (n - 1)) }]);
  check('pinch-needs-engage', noEngage.zoom === 1, `zoom=${noEngage.zoom}`);
  // 握拳過程經過捏合（約 0.1 秒）不縮放
  const tr = run([still('open', 300), still('pinch', 100, { gap: 0.1 }), still('fist', 1500)]);
  check('fist-transition-no-zoom', tr.zoom === 1 && Math.abs(tr.yaw) < 1e-9, `zoom=${tr.zoom}`);
  // 縮放中握拳放開：捏緊帶來的縮小被倒回
  const zf = run([still('pinch', 400, { gap: 0.6 }), still('pinch', 300, { gap: 0.6 }), { pose: 'pinch', ms: 90, gap: (i, n) => 0.6 - 0.5 * (i / (n - 1)) }, still('fist', 600)]);
  check('zoom-release-rewind', Math.abs(zf.zoom - 1) < 0.05, `zoom=${f3(zf.zoom)}`);
}

// ==== ✌️ V 字移動＝平移 ====
{
  // 前鏡頭：原始 x 變小＝使用者看到手往畫面右
  const r = run([still('v', 400, { x: 0.65 }), move('v', 800, 0.65, 0.35), still('v', 100, { x: 0.35 })]);
  check('v-right-pans-right', r.panX > 0.2 && Math.abs(r.yaw) < 1e-9 && r.zoom === 1, `畫面右移 0.30：panX=${f3(r.panX)} yaw=${r.yaw}`);
  const l = run([still('v', 400, { x: 0.35 }), move('v', 800, 0.35, 0.65)]);
  check('v-left-pans-left', l.panX < -0.2, `畫面左 panX=${f3(l.panX)}`);
}

// ==== 🖐 張開手掌：停住 0.1 秒切換（只做這件事）====
{
  const r = run([still('open', 4000)]);
  const t = r.events.map((e) => e.t);
  check('palm-hold-toggles-once', r.events.length === 1 && t[0] >= 0.13 && t[0] <= 0.14, `4 秒只觸發 1 次，t=${t[0]?.toFixed(3)}s`);
  const jt = run([still('open', 4000, { jitter: 0.003 })]);
  check('palm-hold-jitter-once', jt.events.length === 1 && jt.events[0].t <= 0.2, `抖動 ±0.003：${jt.events.length} 次，t=${jt.events[0]?.t.toFixed(3)}s`);
  const mv = run([move('open', 3000, 0.2, 0.8), move('open', 3000, 0.8, 0.2)]);
  check('palm-move-no-toggle-no-motion', !mv.events.length && Math.abs(mv.yaw) + Math.abs(mv.panX) < 1e-9 && mv.zoom === 1, `移動 6 秒：觸發 ${mv.events.length} 次`);
  const ms = run([move('open', 1000, 0.3, 0.6), still('open', 1500, { x: 0.6 })]);
  check('palm-move-then-hold', ms.events.length === 1 && ms.events[0].t >= 1.0 + HOLD_MS / 1000 && ms.events[0].t <= 1.35, `停下 1.00s → 觸發 ${ms.events[0]?.t.toFixed(3)}s`);
  // 展開→收合：手掌離開再回來就再觸發（同一手勢）
  const re = run([still('open', 900), still('fist', 1200), still('open', 1200)]);
  const g = re.events.length === 2 ? re.events[1].t - re.events[0].t : 0;
  check('palm-retrigger-after-leave', re.events.length === 2, `兩次：${re.events.map((e) => e.t.toFixed(2)).join('s, ')}s`);
  const back = run([still('open', 500), { lost: true, frames: 6 }, still('open', 500)]);
  check('palm-explode-then-collapse-quick', back.events.length === 2, `手放下 0.2 秒再張開：${back.events.map((e) => e.t.toFixed(2)).join('s, ')}s`);
  // 冷卻 0.7 秒：離開 0.15 秒馬上回來不觸發第二次
  const quick = run([still('open', 300), still('index', 150), still('open', 300)]);
  check('palm-cooldown', quick.events.length === 1, `冷卻 ${COOLDOWN_MS} ms 內不再觸發（${quick.events.length} 次）`);
  // 單幀誤判不算手掌離開：一直張著手 4 秒只觸發 1 次
  const gl = run([still('open', 1000), still('half', 0, { frames: 1 }), still('open', 1500), still('half', 0, { frames: 2 }), still('open', 1500)]);
  check('palm-glitch-no-rearm', gl.events.length === 1, `張著手中途 1～2 幀誤判：${gl.events.length} 次`);
}
// ==== 經過張開手掌去握拳／V／捏合：不切換（以及實際門檻）====
{
  // 真實轉換：手從休息（食指）張開再握拳，張開手掌只出現 1～2 幀（33～66 ms）
  const rows = [];
  for (const target of ['fist', 'v', 'pinch']) {
    for (const openMs of [33, 67, 100, 133]) {
      const r = run([still('index', 600), still('open', openMs), still(target, 1200, target === 'pinch' ? { gap: 0.1 } : {})]);
      rows.push({ target, openMs, n: r.events.length });
    }
    const pass = rows.filter((x) => x.target === target && x.openMs <= 67).every((x) => x.n === 0);
    check(`palm-pass-to-${target}-no-toggle`, pass, rows.filter((x) => x.target === target).map((x) => `張開 ${x.openMs}ms→${x.n}`).join(' '));
  }
  // 握拳旋轉後張手放開：放開後冷卻 0.7 秒，張手停住不會順便切換；冷卻過後才可切換
  const rel = run([still('fist', 400, { x: 0.35 }), move('fist', 600, 0.35, 0.6), still('open', 600, { x: 0.6 })]);
  check('release-open-no-toggle', rel.events.length === 0, `放開後張手 0.6 秒：觸發 ${rel.events.length} 次`);
  const rel2 = run([still('fist', 400, { x: 0.35 }), move('fist', 600, 0.35, 0.6), still('open', 1500, { x: 0.6 })]);
  check('release-open-then-hold-toggles', rel2.events.length === 1, `放開後張手 1.5 秒：觸發 ${rel2.events.length} 次 t=${rel2.events[0]?.t.toFixed(2)}s`);
  // 張開手掌移動中握拳：移動中不累積
  const mvf = run([move('open', 400, 0.3, 0.6), move('fist', 600, 0.6, 0.4)]);
  check('moving-palm-to-fist-no-toggle', mvf.events.length === 0, `觸發 ${mvf.events.length} 次`);
}

// ==== ☝️ 休息、其他 ====
{
  const r = run([move('index', 1500, 0.2, 0.8)]);
  check('index-rest-no-motion', Math.abs(r.yaw) + Math.abs(r.panX) < 1e-9 && !r.events.length && r.statuses.includes('rest'), `yaw=${r.yaw}`);
  const h = run([move('half', 1500, 0.2, 0.8)]);
  check('half-open-no-motion', Math.abs(h.yaw) + Math.abs(h.panX) < 1e-9, `yaw=${h.yaw}`);
  const far = run([still('fist', 300, { scale: 0.05 }), move('fist', 800, 0.3, 0.7, 0.6, 0.6, { scale: 0.05 })]);
  check('too-far-hint-only', Math.abs(far.yaw) < 1e-9 && far.statuses.at(-1) === 'far', `status=${far.statuses.at(-1)}`);
  const low = run([still('fist', 300, { score: 0.4 }), move('fist', 800, 0.3, 0.7, 0.6, 0.6, { score: 0.4 })]);
  check('low-confidence-hint-only', Math.abs(low.yaw) < 1e-9 && low.statuses.at(-1) === 'far', `status=${low.statuses.at(-1)}`);
}
// ==== 偵測較慢（15fps）====
{
  const r = run([still('fist', 400, { x: 0.35 }), move('fist', 800, 0.35, 0.65)], { fps: 15 });
  check('slow-device-rotate', r.yaw < -0.5, `15fps yaw=${f3(r.yaw)}`);
  const p = run([still('open', 2000)], { fps: 15 });
  check('slow-device-palm-hold', p.events.length === 1 && p.events[0].t <= 0.25, `15fps 觸發 ${p.events[0]?.t.toFixed(3)}s（要 3 幀）`);
}

const failed = results.filter((r) => !r.ok);
console.log('\n==== GESTURE UNIT ====');
for (const r of results) console.log(`${r.ok ? 'OK' : 'XX'}  ${r.n}${r.m ? ' — ' + r.m : ''}`);
console.log(failed.length ? `${failed.length} failed` : `all ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
