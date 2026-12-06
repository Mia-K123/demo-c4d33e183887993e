import { classifyPose, createGestureMachine, applyMirrorX, palmCenter, handSize, HOLD_MS, COOLDOWN_MS, ROT_PER_W, AXIS_DEAD } from './gestures.mjs';
const ex = (r) => r.events.filter((e) => e.type === 'explode');
const co = (r) => r.events.filter((e) => e.type === 'collapse');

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
    : pose === 'indexHalf' ? [false, 'half', 'half', 'half'] // 其他三指都半彎（沒有一指彎起）
    : pose === 'v' ? [false, false, true, true]
    : pose === 'fist3' ? [true, true, true, false] // 三指捲、小指略伸
    : pose === 'half' ? [true, true, false, false]
    : [true, true, true, true]; // fist
  fingers.forEach((f, i) => {
    const bx = x + xs[f.mcp] * scale;
    lm[f.mcp] = pt(bx, mcpY);
    if (curlSet[i] === 'half') {
      // 半彎：指根往上一點再往前折（不算伸直也不算彎起）
      lm[f.pip] = pt(bx, mcpY - palm * 0.3);
      lm[f.dip] = pt(bx, mcpY - palm * 0.35);
      lm[f.tip] = pt(bx, mcpY - palm * 0.3);
    } else if (curlSet[i]) {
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
  } else if (pose === 'index' || pose === 'v' || pose === 'indexHalf') {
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
  const okEv = pose === 'open' ? ex(r).length === 1 && toggles === 1 : pose === 'fist' ? co(r).length === 1 && toggles === 1 : toggles === 0;
  check(`still-${pose}-no-motion`, moved < 1e-9 && okEv, `抖動 ±0.003、3 秒：yaw=${f3(r.yaw)} pan=${f3(r.panX)} zoom=${f3(r.zoom)} 觸發=${toggles}`);
}

// ==== ☝️ 一根手指：左右＝旋轉、上下＝平移（軸鎖定）====
const F = 'index';
{
  // 前鏡頭（鏡像）：使用者看到手往畫面左＝原始 x 變大
  const L = run([still(F, 400, { x: 0.35 }), move(F, 800, 0.35, 0.65)]);
  const R = run([still(F, 400, { x: 0.65 }), move(F, 800, 0.65, 0.35)]);
  check('finger-left-turns-left', L.yaw < -0.6 && R.yaw > 0.6, `畫面左 yaw=${f3(L.yaw)}、畫面右 yaw=${f3(R.yaw)}（手移 0.30 → 理想 ±${f3(0.3 * ROT_PER_W)}，扣軸鎖定 ${AXIS_DEAD}）`);
  check('finger-horizontal-rotates-only', Math.abs(L.panX) + Math.abs(L.panY) < 1e-9 && Math.abs(L.pitch) < 1e-9 && L.zoom === 1 && !L.events.length, `panY=${f3(L.panY)} pitch=${f3(L.pitch)} zoom=${L.zoom}`);
  const rl = run([still(F, 400, { x: 0.65 }), move(F, 800, 0.65, 0.35)], { mirrored: false });
  check('finger-left-turns-left-rear', rl.yaw < -0.6, `後鏡頭畫面左 yaw=${f3(rl.yaw)}`);
  const up = run([still(F, 400, { y: 0.7 }), move(F, 800, 0.5, 0.5, 0.7, 0.4)]);
  const dn = run([still(F, 400, { y: 0.4 }), move(F, 800, 0.5, 0.5, 0.4, 0.7)]);
  check('finger-vertical-pans-only', up.panY < -0.2 && dn.panY > 0.2 && Math.abs(up.yaw) + Math.abs(dn.yaw) < 1e-9 && Math.abs(up.panX) < 1e-9,
    `手往上 panY=${f3(up.panY)}（app 端＝模型往上）、往下 panY=${f3(dn.panY)}、yaw=${f3(up.yaw)}`);
  // 斜向：主軸以外完全不動
  const dx = run([still(F, 400, { x: 0.35, y: 0.6 }), move(F, 800, 0.35, 0.65, 0.6, 0.48)]);
  check('finger-diagonal-locks-x', dx.yaw < -0.5 && Math.abs(dx.panY) < 1e-9, `右上斜（水平 0.30、垂直 0.12）：yaw=${f3(dx.yaw)} panY=${f3(dx.panY)}`);
  const dy = run([still(F, 400, { x: 0.5, y: 0.75 }), move(F, 800, 0.5, 0.38, 0.75, 0.45)]);
  check('finger-diagonal-locks-y', dy.panY < -0.2 && Math.abs(dy.yaw) < 1e-9, `斜上（垂直 0.30、水平 0.12）：panY=${f3(dy.panY)} yaw=${f3(dy.yaw)}`);
  // 抖動斜線：水平移動中加上下 ±0.01 抖動，不漏到平移
  const wob = run([still(F, 400, { x: 0.35 }), { pose: F, ms: 800, x: (i, n) => 0.35 + 0.3 * i / (n - 1), y: (i) => 0.6 + 0.01 * Math.sin(i * 1.7) }]);
  check('finger-wobble-no-leak', wob.yaw < -0.6 && Math.abs(wob.panY) < 1e-9, `yaw=${f3(wob.yaw)} panY=${wob.panY}`);
  // 停住後換方向：先左右、停 0.3 秒、再上下 → 兩件事各做一次
  const turn = run([still(F, 400, { x: 0.35, y: 0.6 }), move(F, 500, 0.35, 0.55), still(F, 300, { x: 0.55, y: 0.6 }), move(F, 500, 0.55, 0.55, 0.6, 0.4)]);
  check('finger-stop-then-change-axis', turn.yaw < -0.3 && turn.panY < -0.1, `先左 yaw=${f3(turn.yaw)}，停 0.3 秒再往上 panY=${f3(turn.panY)}`);
  // 不停就轉彎（L 形）：仍鎖在第一個軸
  const ell = run([still(F, 400, { x: 0.35, y: 0.6 }), move(F, 500, 0.35, 0.55), move(F, 500, 0.55, 0.55, 0.6, 0.4)]);
  check('finger-no-stop-keeps-axis', ell.yaw < -0.3 && Math.abs(ell.panY) < 1e-9, `L 形不停：yaw=${f3(ell.yaw)} panY=${f3(ell.panY)}`);
  // 抓住要 150 ms 穩定＋100 ms 定錨
  const g = run([move(F, 240, 0.3, 0.5)]);
  check('finger-grab-delay', Math.abs(g.yaw) < 1e-9, `0.24 秒內 yaw=${f3(g.yaw)}`);
  const g2 = run([move(F, 700, 0.3, 0.6)]);
  const t1 = g2.trace.find((e) => Math.abs(e.yaw) > 1e-6);
  check('finger-grab-starts', t1 && t1.t >= 150 && t1.t <= 330, `開始轉的時間 ${t1 ? t1.t.toFixed(0) : '-'} ms（投票＋100 抓住＋50 定錨＋先動 0.01）`);
  // 短筆畫不吃掉：只移 0.03 個畫面寬
  const sh = run([still(F, 400, { x: 0.5 }), move(F, 200, 0.5, 0.53), still(F, 300, { x: 0.53 })]);
  check('finger-short-stroke-no-loss', sh.yaw < -0.03 * ROT_PER_W * 0.85, `移 0.03：yaw=${f3(sh.yaw)}（理想 ${f3(-0.03 * ROT_PER_W)}）`);
  // 真機常見：食指沒被判成「伸直」（指向鏡頭變短）、其他手指半彎 → 已抓住時仍算一根手指
  const loose = run([still(F, 400, { x: 0.35 }), move(F, 300, 0.35, 0.45), { pose: 'indexHalf', ms: 500, x: (i, n) => 0.45 + 0.2 * i / (n - 1) }]);
  check('finger-loose-keeps-moving', loose.yaw < -0.9, `移動中其他手指半彎：yaw=${f3(loose.yaw)}`);
  // 慢慢漂移（< 0.4 手掌大小／秒）不會累積成一筆
  const drift = run([still(F, 400, { x: 0.5 }), move(F, 4000, 0.5, 0.52)]);
  check('finger-slow-drift-no-motion', Math.abs(drift.yaw) + Math.abs(drift.panY) < 1e-9, `4 秒漂 0.02：yaw=${f3(drift.yaw)}`);
}
// 放開：換手勢＝放開，模型停在原地；沒有慣性；放開時帶動的位移被倒回
{
  const base = [still(F, 400, { x: 0.35 }), move(F, 600, 0.35, 0.6), still(F, 200, { x: 0.6 })];
  const before = run(base).yaw;
  const r2 = run([...base, move('open', 150, 0.6, 0.68), still('open', 400, { x: 0.68 })]);
  check('release-model-stays', Math.abs(r2.yaw - before) < 0.02, `放開前 yaw=${f3(before)}、張手（手掌再移 0.08）後 yaw=${f3(r2.yaw)}`);
  const r3 = run([...base, move('fist', 150, 0.6, 0.68), still('fist', 1000, { x: 0.68 })]);
  check('release-to-fist-stays', Math.abs(r3.yaw - before) < 0.02, `握拳放開後 yaw=${f3(r3.yaw)}`);
  const lost = run([...base, { lost: true, frames: 30 }]);
  const lt = lost.trace;
  check('hand-lost-no-inertia', Math.abs(lt[lt.length - 1].yaw - lt[lt.length - 25].yaw) < 1e-9, `手離開後 yaw 不再變（${f3(lt[lt.length - 1].yaw)}）`);
  const glitch = run([still(F, 400, { x: 0.35 }), move(F, 300, 0.35, 0.45), still('open', 0, { frames: 1, x: 0.45 }), move(F, 300, 0.45, 0.55)]);
  check('one-frame-glitch-keeps-grab', glitch.yaw < -0.3, `一幀誤判張手：yaw=${f3(glitch.yaw)}`);
}
// 姿勢遲滯：一根手指 vs 捏合 vs 張開手掌
{
  const half = classifyPose(makeHand({ pose: 'indexHalf' }));
  check('classify-index-half-not-entered', half.g !== 'index' && half.indexLoose, `其他三指都半彎：單幀判 ${half.g}（不直接進入一根手指），寬鬆=${half.indexLoose}`);
  const hy = run([still(F, 400, { x: 0.35 }), move(F, 400, 0.35, 0.5), { pose: 'indexHalf', ms: 400, x: (i, n) => 0.5 + 0.15 * i / (n - 1) }]);
  const ref = run([still(F, 400, { x: 0.35 }), move(F, 400, 0.35, 0.5), { pose: F, ms: 400, x: (i, n) => 0.5 + 0.15 * i / (n - 1) }]);
  check('finger-hysteresis-half-middle', Math.abs(hy.yaw - ref.yaw) < 0.05, `移動中其他三指半彎仍算一根手指：yaw=${f3(hy.yaw)}（全程一根手指 ${f3(ref.yaw)}）`);
  const nearThumb = run([still(F, 400), still('pinch', 600, { gap: 0.2 }), still(F, 300)]);
  check('finger-thumb-near-not-zoom', nearThumb.zoom === 1 && nearThumb.statuses.every((x) => x !== 'zoom'), `一根手指時拇指靠近到 0.2（未到 0.15）：不進入縮放`);
  const realPinch = run([still(F, 400), still('pinch', 300, { gap: 0.05 }), { pose: 'pinch', ms: 600, gap: (i, n) => 0.05 + 0.6 * i / (n - 1) }]);
  check('finger-to-pinch-zooms', realPinch.zoom > 1.5, `一根手指→真的捏住再張開：zoom=${f3(realPinch.zoom)}`);
  const noPinchFromIdle = classifyPose(makeHand({ pose: 'pinch', gap: 0.2 }));
  check('classify-pinch-0.2-from-idle', noPinchFromIdle.g === 'pinch', `沒抓住時 0.2 仍判捏合（進入門檻 0.25）`);
  const op = run([still(F, 400), still('open', 300), still(F, 100)]);
  check('finger-to-open-releases', op.statuses.includes('open') || op.statuses.includes('chargeOpen'), `一根手指→張開手掌會放開`);
}

// ==== 🤏 捏住後張開／靠近＝縮放 ====
{
  const zin = run([still('pinch', 400, { gap: 0.15 }), { pose: 'pinch', ms: 600, gap: (i, n) => 0.15 + 0.75 * (i / (n - 1)) }, still('pinch', 200, { gap: 0.9 })]);
  check('pinch-spread-zooms-in', zin.zoom > 2, `捏住後張開到 0.9：zoom=${f3(zin.zoom)}`);
  const zout = run([still('pinch', 400, { gap: 0.22 }), { pose: 'pinch', ms: 500, gap: (i, n) => 0.22 - 0.2 * (i / (n - 1)) }, still('pinch', 200, { gap: 0.02 })]);
  check('pinch-close-zooms-out', zout.zoom < 0.7, `捏緊到 0.02：zoom=${f3(zout.zoom)}`);
  check('pinch-zoom-only', Math.abs(zin.yaw) < 1e-9 && Math.abs(zin.panX) + Math.abs(zin.panY) < 1e-9, `yaw=${zin.yaw} pan=${zin.panY}`);
  const noEngage = run([{ pose: 'pinch', ms: 1000, gap: (i, n) => 0.5 + 0.4 * (i / (n - 1)) }]);
  check('pinch-needs-engage', noEngage.zoom === 1, `zoom=${noEngage.zoom}`);
  const tr = run([still('open', 300), still('pinch', 100, { gap: 0.1 }), still('fist', 1500)]);
  check('fist-transition-no-zoom', tr.zoom === 1 && Math.abs(tr.yaw) < 1e-9, `zoom=${tr.zoom}`);
  const zf = run([still('pinch', 400, { gap: 0.6 }), still('pinch', 300, { gap: 0.6 }), { pose: 'pinch', ms: 90, gap: (i, n) => 0.6 - 0.5 * (i / (n - 1)) }, still('fist', 600)]);
  check('zoom-release-rewind', Math.abs(zf.zoom - 1) < 0.05, `zoom=${f3(zf.zoom)}`);
}

// ==== ✊ 握拳、✌️ V：休息（不再旋轉／平移）====
{
  for (const pose of ['fist', 'v']) {
    const r = run([move(pose, 800, 0.35, 0.65, 0.7, 0.4), move(pose, 800, 0.65, 0.35, 0.4, 0.7)]);
    check(`${pose}-moves-nothing`, Math.abs(r.yaw) + Math.abs(r.pitch) + Math.abs(r.panX) + Math.abs(r.panY) < 1e-9 && r.zoom === 1 && !r.events.length,
      `移動 1.6 秒：yaw=${r.yaw} pan=${r.panY} 觸發 ${r.events.length} 次（移動中握拳不收合）`);
  }
}

// ==== 🖐 張手停住 0.1 秒＝展開；✊ 握拳停住 0.1 秒＝收合 ====
{
  const r = run([still('open', 4000)]);
  check('palm-hold-explodes-once', ex(r).length === 1 && r.events.length === 1 && r.events[0].t >= 0.13 && r.events[0].t <= 0.14, `4 秒只觸發 1 次 explode，t=${r.events[0]?.t.toFixed(3)}s`);
  const f = run([still('fist', 4000)]);
  check('fist-hold-collapses-once', co(f).length === 1 && f.events.length === 1 && f.events[0].t <= 0.14, `4 秒只觸發 1 次 collapse，t=${f.events[0]?.t.toFixed(3)}s`);
  const jt = run([still('open', 4000, { jitter: 0.003 })]);
  check('palm-hold-jitter-once', jt.events.length === 1 && jt.events[0].t <= 0.2, `抖動 ±0.003：${jt.events.length} 次，t=${jt.events[0]?.t.toFixed(3)}s`);
  // 展開後馬上握拳 → 0.1～0.2 秒內收合（冷卻只擋同一手勢）
  for (const gap of [0, 67, 150]) {
    const of = run([still('open', 300), ...(gap ? [still('half', gap)] : []), still('fist', 600)]);
    const fistAt = 0.3 + gap / 1000;
    const c = co(of)[0];
    check(`open-then-fist-collapses-${gap}`, ex(of).length === 1 && c && c.t - fistAt <= 0.2, `展開 ${ex(of)[0]?.t.toFixed(3)}s，中間 ${gap} ms 過渡，握拳後 ${c ? ((c.t - fistAt) * 1000).toFixed(0) : '-'} ms 收合`);
  }
  const fo = run([still('fist', 300), still('open', 600)]);
  check('fist-then-open-explodes', co(fo).length === 1 && ex(fo).length === 1 && ex(fo)[0].t - 0.3 <= 0.2, `收合後張手 ${((ex(fo)[0]?.t - 0.3) * 1000).toFixed(0)} ms 展開`);
  const mv = run([move('open', 3000, 0.2, 0.8), move('open', 3000, 0.8, 0.2)]);
  check('palm-move-no-toggle-no-motion', !mv.events.length && Math.abs(mv.yaw) + Math.abs(mv.panY) < 1e-9 && mv.zoom === 1, `移動 6 秒：觸發 ${mv.events.length} 次`);
  const ms = run([move('open', 1000, 0.3, 0.6), still('open', 1500, { x: 0.6 })]);
  check('palm-move-then-hold', ms.events.length === 1 && ms.events[0].t >= 1.0 + HOLD_MS / 1000 && ms.events[0].t <= 1.35, `停下 1.00s → 觸發 ${ms.events[0]?.t.toFixed(3)}s`);
  const re = run([still('open', 900), still('fist', 1200), still('open', 1200)]);
  check('palm-fist-palm', re.events.map((e) => e.type).join(',') === 'explode,collapse,explode', `張手→握拳→張手：${re.events.map((e) => e.type[0] + '@' + e.t.toFixed(2)).join(' ')}`);
  const back = run([still('open', 500), { lost: true, frames: 6 }, still('open', 500)]);
  check('palm-again-after-leave', ex(back).length === 2, `手放下 0.2 秒再張開：explode ${ex(back).length} 次（已展開時畫面端不動）`);
  const quick = run([still('open', 300), still('v', 150), still('open', 300)]);
  check('palm-cooldown', ex(quick).length === 1, `同一手勢冷卻 ${COOLDOWN_MS} ms 內不再觸發（${ex(quick).length} 次）`);
  const gl = run([still('open', 1000), still('half', 0, { frames: 1 }), still('open', 1500), still('half', 0, { frames: 2 }), still('open', 1500)]);
  check('palm-glitch-no-rearm', gl.events.length === 1, `張著手中途 1～2 幀誤判：${gl.events.length} 次`);
}
// ==== 經過張開手掌去一根手指／捏合／握拳／V：不切換 ====
{
  for (const target of ['index', 'pinch', 'fist', 'v']) {
    const rows = [];
    for (const openMs of [33, 67, 100, 133]) {
      const r = run([still('v', 600), still('open', openMs), still(target, 1200, target === 'pinch' ? { gap: 0.1 } : {})]);
      rows.push({ openMs, n: ex(r).length });
    }
    check(`palm-pass-to-${target}-no-explode`, rows.filter((x) => x.openMs <= 100).every((x) => x.n === 0), rows.map((x) => `張開 ${x.openMs}ms→${x.n}`).join(' '));
  }
  // 一根手指旋轉後張手放開：放開後冷卻 0.7 秒，張手停住不會順便切換；冷卻過後才可切換
  const rel = run([still(F, 400, { x: 0.35 }), move(F, 600, 0.35, 0.6), still('open', 600, { x: 0.6 })]);
  const relF = run([still(F, 400, { x: 0.35 }), move(F, 600, 0.35, 0.6), still('fist', 600, { x: 0.6 })]);
  check('finger-release-fist-no-collapse', relF.events.length === 0, `一根手指轉完握拳 0.6 秒：觸發 ${relF.events.length} 次`);
  check('finger-release-open-no-toggle', rel.events.length === 0, `放開後張手 0.6 秒：觸發 ${rel.events.length} 次`);
  const rel2 = run([still(F, 400, { x: 0.35 }), move(F, 600, 0.35, 0.6), still('open', 1500, { x: 0.6 })]);
  check('finger-release-open-then-hold-toggles', rel2.events.length === 1, `放開後張手 1.5 秒：觸發 ${rel2.events.length} 次 t=${rel2.events[0]?.t.toFixed(2)}s`);
  // 張開手掌→一根手指：手指伸出過程不切換、也不轉
  const p2f = run([still('v', 600), still('open', 67), move(F, 800, 0.5, 0.7)]);
  check('palm-to-finger-transition', p2f.events.length === 0 && p2f.yaw < -0.15, `觸發 ${p2f.events.length} 次，之後一根手指照常旋轉（往畫面左）yaw=${f3(p2f.yaw)}`);
  const mvf = run([move('open', 400, 0.3, 0.6), move(F, 600, 0.6, 0.4)]);
  check('moving-palm-to-finger-no-toggle', mvf.events.length === 0, `觸發 ${mvf.events.length} 次`);
}

// ==== 其他 ====
{
  const h = run([move('half', 1500, 0.2, 0.8)]);
  check('half-open-no-motion', Math.abs(h.yaw) + Math.abs(h.panY) < 1e-9, `yaw=${h.yaw}`);
  const far = run([still(F, 300, { scale: 0.05 }), move(F, 800, 0.3, 0.7, 0.6, 0.6, { scale: 0.05 })]);
  check('too-far-hint-only', Math.abs(far.yaw) < 1e-9 && far.statuses.at(-1) === 'far', `status=${far.statuses.at(-1)}`);
  const low = run([still(F, 300, { score: 0.4 }), move(F, 800, 0.3, 0.7, 0.6, 0.6, { score: 0.4 })]);
  check('low-confidence-hint-only', Math.abs(low.yaw) < 1e-9 && low.statuses.at(-1) === 'far', `status=${low.statuses.at(-1)}`);
}
// ==== 偵測較慢（15fps）====
{
  const r = run([still(F, 400, { x: 0.35 }), move(F, 800, 0.35, 0.65)], { fps: 15 });
  check('slow-device-rotate', r.yaw < -0.5, `15fps yaw=${f3(r.yaw)}`);
  const u = run([still(F, 400, { y: 0.7 }), move(F, 800, 0.5, 0.5, 0.7, 0.4)], { fps: 15 });
  check('slow-device-pan', u.panY < -0.2 && Math.abs(u.yaw) < 1e-9, `15fps panY=${f3(u.panY)}`);
  const p = run([still('open', 2000)], { fps: 15 });
  check('slow-device-palm-hold', p.events.length === 1 && p.events[0].t <= 0.25, `15fps 觸發 ${p.events[0]?.t.toFixed(3)}s（要 3 幀）`);
}

const failed = results.filter((r) => !r.ok);
console.log('\n==== GESTURE UNIT ====');
for (const r of results) console.log(`${r.ok ? 'OK' : 'XX'}  ${r.n}${r.m ? ' — ' + r.m : ''}`);
console.log(failed.length ? `${failed.length} failed` : `all ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
