import { classifyPose, createGestureMachine, applyMirrorX, palmCenter, HOLD_S } from './gestures.mjs';

function pt(x, y) { return { x, y, z: 0 }; }

export function makeHand({ x = 0.5, y = 0.7, pose = 'open', scale = 0.22, jitter = 0 } = {}) {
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
    const ix = lm[8].x, iy = lm[8].y;
    lm[1] = pt(x - scale * 0.18, y - palm * 0.25);
    lm[2] = pt(x - scale * 0.28, mcpY - scale * 0.15);
    lm[3] = pt(ix - scale * 0.08, iy + scale * 0.06);
    lm[4] = pt(ix - scale * 0.03, iy + scale * 0.02);
  } else if (pose === 'index') {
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

function run(seq, { mirrored = false, fps = 30 } = {}) {
  const g = createGestureMachine();
  const events = [];
  let yaw = 0, pitch = 0, zoom = 1, panX = 0, panY = 0, maxCharge = 0;
  const statuses = [];
  let now = 1000;
  const dt = 1000 / fps;
  for (const step of seq) {
    const n = step.frames ?? 1;
    for (let i = 0; i < n; i++) {
      now += dt;
      const x = typeof step.x === 'function' ? step.x(i, n, now) : step.x;
      const y = typeof step.y === 'function' ? step.y(i, n, now) : (step.y ?? 0.7);
      const lm = step.lm ? step.lm(i, n) : makeHand({ x, y, pose: step.pose, jitter: step.jitter || 0 });
      const r = g.update({ now, landmarks: step.lost ? null : lm, mirrored, zoom });
      zoom = r.zoom;
      panX += r.dPanX || 0; panY += r.dPanY || 0;
      maxCharge = Math.max(maxCharge, r.charge || 0);
      statuses.push(r.status);
      // 偵測 ~30fps、畫面 60fps：在兩個偵測之間補 tick
      const steps = Math.max(1, Math.round((dt / 1000) * 60));
      const slice = (dt / 1000) / steps;
      for (let k = 0; k < steps; k++) {
        const tr = g.tick(slice);
        yaw += tr.dYaw;
        pitch += tr.dPitch;
      }
      if (r.triggered) events.push({ type: r.triggered, now, yaw, charge: r.charge });
    }
  }
  return { yaw, pitch, zoom, panX, panY, maxCharge, statuses, events, machine: g };
}

const results = [];
const pass = (n, m = '') => { results.push({ n, ok: true, m }); console.log('PASS', n, m); };
const fail = (n, m) => { results.push({ n, ok: false, m }); console.error('FAIL', n, m); };

// --- classify ---
{
  const cases = [
    ['open', 'open'],
    ['fist', 'fist'],
    ['fist3', 'fist'],
    ['pinch', 'pinch'],
    ['index', 'index'],
    ['half', 'move'],
  ];
  for (const [pose, expect] of cases) {
    const c = classifyPose(makeHand({ pose }));
    if (c.g !== expect) fail(`classify-${pose}`, JSON.stringify(c));
    else pass(`classify-${pose}`, `nExt=${c.nExt} nCurled=${c.nCurled} pinchD=${c.pinchD.toFixed(2)}`);
  }
}

// 優先：捏合 > 食指 > 握拳 > 張開。捏合時其他指可張開。
{
  const lm = makeHand({ pose: 'open' });
  // 把拇指拉近食指尖，應判 pinch 而非 open
  lm[4] = { x: lm[8].x + 0.01, y: lm[8].y + 0.01, z: 0 };
  const c = classifyPose(lm);
  if (c.g !== 'pinch') fail('priority-pinch-over-open', JSON.stringify(c));
  else pass('priority-pinch-over-open', `pinchD=${c.pinchD.toFixed(2)}`);
}

// 握拳即使拇指外貼也不該變 pinch（食指已捲曲）
{
  const c = classifyPose(makeHand({ pose: 'fist' }));
  if (c.g !== 'fist') fail('fist-ignores-thumb', JSON.stringify(c));
  else pass('fist-ignores-thumb', `pinchD=${c.pinchD.toFixed(2)} nCurled=${c.nCurled}`);
}

// --- still open → explode once, cooldown ---
{
  const r = run([
    { pose: 'open', x: 0.5, y: 0.7, frames: 25 },
    { pose: 'open', x: 0.5, y: 0.7, frames: 15 },
  ]);
  const exp = r.events.filter((e) => e.type === 'explode');
  if (exp.length !== 1) fail('open-explode-once', JSON.stringify(r.events));
  else pass('open-explode-once', `t=${((exp[0].now - 1000) / 1000).toFixed(2)}s`);
}

// --- still fist → collapse ---
{
  const r = run([{ pose: 'fist', x: 0.5, y: 0.7, frames: 25 }]);
  const col = r.events.filter((e) => e.type === 'collapse');
  if (col.length !== 1) fail('fist-collapse', JSON.stringify(r.events));
  else pass('fist-collapse', `t=${((col[0].now - 1000) / 1000).toFixed(2)}s`);
}

// --- jittery real-ish fist（小幅抖動、拇指外貼、偶發 3 指捲）仍應收合 ---
{
  const r = run([{
    pose: 'fist', x: 0.5, y: 0.7, frames: 30, jitter: 0.01,
    lm: (i) => makeHand({ pose: i % 7 === 0 ? 'fist3' : 'fist', x: 0.5 + Math.sin(i) * 0.008, y: 0.7 + Math.cos(i * 1.3) * 0.006 }),
  }]);
  const col = r.events.filter((e) => e.type === 'collapse');
  if (col.length < 1) fail('jittery-fist-collapse', JSON.stringify(r.events));
  else pass('jittery-fist-collapse', `n=${col.length} t=${((col[0].now - 1000) / 1000).toFixed(2)}s`);
}

// --- 只伸食指左右移：旋轉，不開合 ---
{
  const frames = 30;
  const r = run([
    { pose: 'index', x: 0.25, y: 0.7, frames: 8 },
    { pose: 'index', x: (i, n) => 0.25 + 0.4 * ((i + 1) / n), y: 0.7, frames },
  ]);
  if (r.events.length) fail('index-no-trigger', JSON.stringify(r.events));
  else pass('index-no-trigger');
  if (r.yaw <= 0.3) fail('index-rotates', `yaw=${r.yaw.toFixed(3)}`);
  else pass('index-rotates', `yaw=${r.yaw.toFixed(3)}`);
}

// 握拳停住（沒移動）不會旋轉
{
  const r = run([{ pose: 'fist', x: 0.5, y: 0.7, frames: 20 }]);
  if (Math.abs(r.yaw) > 0.05) fail('still-fist-does-not-rotate', `yaw=${r.yaw}`);
  else pass('still-fist-does-not-rotate', `yaw=${r.yaw.toFixed(4)}`);
}

// --- pinch zoom, not collapse ---
{
  const g = createGestureMachine();
  let zoom = 1, now = 1000, triggered = [];
  for (let i = 0; i < 20; i++) {
    now += 1000 / 30;
    const lm = makeHand({ pose: 'pinch', x: 0.5 });
    lm[8].x += 0.02 * i;
    const r = g.update({ now, landmarks: lm, zoom });
    zoom = r.zoom;
    if (r.triggered) triggered.push(r.triggered);
  }
  if (triggered.length) fail('pinch-no-trigger', JSON.stringify(triggered));
  else pass('pinch-no-trigger');
  if (!(zoom > 1.05)) fail('pinch-zooms', `zoom=${zoom}`);
  else pass('pinch-zooms', `zoom=${zoom.toFixed(3)}`);
}

// --- 前鏡頭鏡像：使用者向右（raw x 變小）→ yaw 增加 ---
{
  const rawL = palmCenter(makeHand({ x: 0.7 }));
  const rawR = palmCenter(makeHand({ x: 0.3 }));
  const mL = applyMirrorX(rawL, { facing: 'user' });
  const mR = applyMirrorX(rawR, { facing: 'user' });
  if (!(mL.x < mR.x) || !mL.mirrored) fail('mirror-front', JSON.stringify({ mL, mR }));
  else pass('mirror-front', `left ${mL.x.toFixed(2)} < right ${mR.x.toFixed(2)}`);
  const rearL = applyMirrorX(rawL, { facing: 'environment' });
  if (rearL.mirrored) fail('mirror-rear', 'should not mirror');
  else pass('mirror-rear');

  const g = createGestureMachine();
  let yaw = 0, now = 1000;
  for (let i = 0; i < 24; i++) {
    now += 1000 / 30;
    const x = 0.7 - 0.4 * (i / 23);
    const r = g.update({ now, landmarks: makeHand({ pose: 'index', x }), mirrored: true });
    const tr = g.tick(1 / 30);
    yaw += tr.dYaw;
  }
  if (yaw <= 0.25) fail('mirror-yaw-sign', `yaw=${yaw.toFixed(3)}`);
  else pass('mirror-yaw-sign', `yaw=${yaw.toFixed(3)}`);
}

// --- 食指旋轉：第一個位移幀立刻有 yaw（不必等多數決）---
{
  const g = createGestureMachine();
  let yaw = 0, now = 1000;
  g.update({ now, landmarks: makeHand({ pose: 'index', x: 0.3 }), mirrored: false });
  now += 1000 / 30;
  g.update({ now, landmarks: makeHand({ pose: 'index', x: 0.42 }), mirrored: false });
  for (let k = 0; k < 2; k++) yaw += g.tick(1 / 60).dYaw;
  if (yaw <= 0.02) fail('index-rotates-immediately', `yaw=${yaw.toFixed(4)}`);
  else pass('index-rotates-immediately', `yaw=${yaw.toFixed(3)}`);
}

// --- 放開食指後慣性續轉，之後逐漸停下 ---
{
  const g = createGestureMachine();
  let yaw = 0, now = 1000;
  for (let i = 0; i < 10; i++) {
    now += 1000 / 30;
    g.update({ now, landmarks: makeHand({ pose: 'index', x: 0.3 + i * 0.03 }) });
    yaw += g.tick(1 / 30).dYaw;
  }
  const afterMove = yaw;
  // 手勢改張開（非食指），速度應帶一段慣性
  now += 1000 / 30;
  g.update({ now, landmarks: makeHand({ pose: 'open', x: 0.3 + 9 * 0.03 }) });
  let coast = 0;
  for (let k = 0; k < 20; k++) {
    const d = g.tick(1 / 60).dYaw;
    coast += d;
    yaw += d;
  }
  if (!(afterMove > 0.2)) fail('index-inertia-move', `afterMove=${afterMove.toFixed(3)}`);
  else if (!(coast > 0.01)) fail('index-inertia-coast', `coast=${coast.toFixed(4)} afterMove=${afterMove.toFixed(3)}`);
  else pass('index-inertia', `move=${afterMove.toFixed(3)} coast=${coast.toFixed(3)}`);
}

// ==== 移動與展開不衝突 ====
const tsec = (e) => ((e.now - 1000) / 1000).toFixed(2);
// (a) 張開手掌一直移動：模型跟著移動，絕不展開、也不旋轉
{
  const r = run([
    { pose: 'open', x: (i, n) => 0.25 + 0.5 * (i / n), y: (i, n) => 0.7 - 0.1 * Math.sin(i / 6), frames: 60 },
    { pose: 'open', x: (i, n) => 0.75 - 0.5 * (i / n), y: 0.7, frames: 60 },
  ]);
  const exp = r.events.filter((e) => e.type === 'explode');
  if (exp.length) fail('moving-palm-never-explodes', JSON.stringify(r.events));
  else pass('moving-palm-never-explodes', `maxCharge=${r.maxCharge.toFixed(2)}`);
  const first = run([{ pose: 'open', x: (i, n) => 0.25 + 0.5 * (i / n), y: 0.7, frames: 60 }]);
  if (!(first.panX > 0.35)) fail('moving-palm-pans', `panX=${first.panX.toFixed(3)}`);
  else pass('moving-palm-pans', `panX=${first.panX.toFixed(3)}（手移 0.50）`);
  if (Math.abs(first.yaw) > 0.05) fail('moving-palm-no-rotate', `yaw=${first.yaw}`);
  else pass('moving-palm-no-rotate', `yaw=${first.yaw.toFixed(4)}`);
  if (!r.statuses.includes('pan')) fail('moving-palm-status-pan', r.statuses.slice(0, 20).join(','));
  else pass('moving-palm-status-pan');
}
// 方向：以使用者在鏡像預覽看到的方向為準。手往畫面左＝yaw 變小（模型往左轉），往右＝變大。
{
  const L = (pose, mirrored, x0, x1, y0 = 0.7, y1 = 0.7) =>
    run([{ pose, x: x0, y: y0, frames: 6 }, { pose, x: (i, n) => x0 + (x1 - x0) * (i / n), y: (i, n) => y0 + (y1 - y0) * (i / n), frames: 30 }], { mirrored });
  // 前鏡頭（鏡像）：使用者手往畫面左＝原始影像 x 變大
  const fl = L('fist', true, 0.3, 0.7), fr = L('fist', true, 0.7, 0.3);
  if (!(fl.yaw < -0.5 && fr.yaw > 0.5)) fail('fist-dir-front', `左 yaw=${fl.yaw.toFixed(2)} 右 yaw=${fr.yaw.toFixed(2)}`);
  else pass('fist-dir-front', `畫面左 yaw=${fl.yaw.toFixed(2)}、畫面右 yaw=${fr.yaw.toFixed(2)}`);
  if (fl.events.length || fr.events.length || Math.hypot(fl.panX, fr.panX) > 1e-6) fail('fist-rotate-only', JSON.stringify([fl.events, fr.events, fl.panX, fr.panX]));
  else pass('fist-rotate-only', '握拳移動：不收合、不平移');
  // 後鏡頭（不鏡像）：手往畫面左＝原始 x 變小
  const rl = L('fist', false, 0.7, 0.3), rr = L('fist', false, 0.3, 0.7);
  if (!(rl.yaw < -0.5 && rr.yaw > 0.5)) fail('fist-dir-rear', `左 yaw=${rl.yaw.toFixed(2)} 右 yaw=${rr.yaw.toFixed(2)}`);
  else pass('fist-dir-rear', `畫面左 yaw=${rl.yaw.toFixed(2)}、畫面右 yaw=${rr.yaw.toFixed(2)}`);
  // 手掌移動同方向：平移、不旋轉
  const pl = L('open', true, 0.3, 0.7);
  if (!(pl.panX < -0.2) || Math.abs(pl.yaw) > 0.05) fail('palm-dir-slides', `panX=${pl.panX.toFixed(2)} yaw=${pl.yaw.toFixed(3)}`);
  else pass('palm-dir-slides', `手掌畫面左 panX=${pl.panX.toFixed(2)}、yaw=${pl.yaw.toFixed(3)}`);
  // 食指旋轉方向一致
  const il = L('index', true, 0.3, 0.7);
  if (!(il.yaw < -0.5)) fail('index-dir-front', `yaw=${il.yaw.toFixed(2)}`);
  else pass('index-dir-front', `食指畫面左 yaw=${il.yaw.toFixed(2)}`);
  // 上下：和食指、觸控一致（手往上＝pitch 變小）
  const pu = L('fist', true, 0.5, 0.5, 0.75, 0.35), iu = L('index', true, 0.5, 0.5, 0.75, 0.35);
  if (!(pu.pitch < -0.3 && iu.pitch < -0.3)) fail('vertical-consistent', `握拳 ${pu.pitch.toFixed(2)} 食指 ${iu.pitch.toFixed(2)}`);
  else pass('vertical-consistent', `手往上：握拳 pitch=${pu.pitch.toFixed(2)}、食指 pitch=${iu.pitch.toFixed(2)}`);
  if (Math.abs(pu.yaw) > 0.1) fail('vertical-no-yaw', `yaw=${pu.yaw.toFixed(3)}`);
  else pass('vertical-no-yaw');
}
// 慢慢移動也算移動（每秒約 0.1 畫面寬）：不展開
{
  const r = run([{ pose: 'open', x: (i, n) => 0.3 + 0.4 * (i / n), y: 0.7, frames: 120 }]);
  if (r.events.length) fail('slow-move-no-explode', JSON.stringify(r.events));
  else pass('slow-move-no-explode', `panX=${r.panX.toFixed(3)}`);
}
// (b) 手停住：約 HOLD_S 後展開，且停住時模型不動
{
  const r = run([{ pose: 'open', x: 0.5, y: 0.7, frames: 30, jitter: 0.004 }]);
  const exp = r.events.filter((e) => e.type === 'explode');
  if (exp.length !== 1) fail('steady-palm-explodes', JSON.stringify(r.events));
  else if ((exp[0].now - 1000) / 1000 < HOLD_S) fail('steady-palm-dwell', tsec(exp[0]));
  else pass('steady-palm-explodes', `t=${tsec(exp[0])}s`);
  if (Math.hypot(r.panX, r.panY) > 0.001 || Math.abs(r.yaw) > 0.05) fail('steady-palm-still', `pan=${r.panX},${r.panY} yaw=${r.yaw}`);
  else pass('steady-palm-still', `yaw=${r.yaw.toFixed(4)}`);
}
// 移動後停下：先穩定，再累積滿才展開
{
  const r = run([
    { pose: 'open', x: (i, n) => 0.25 + 0.4 * (i / n), y: 0.7, frames: 30 },
    { pose: 'open', x: 0.65, y: 0.7, frames: 40 },
  ]);
  const exp = r.events.filter((e) => e.type === 'explode');
  const tStop = 30 / 30;
  if (exp.length !== 1) fail('move-then-hold-explodes', JSON.stringify(r.events));
  else if ((exp[0].now - 1000) / 1000 - tStop < HOLD_S) fail('move-then-hold-dwell', `t=${tsec(exp[0])} stop=${tStop}`);
  else pass('move-then-hold-explodes', `停下 ${tStop.toFixed(2)}s → 展開 ${tsec(exp[0])}s`);
}
// (c) 累積到一半就移動：取消，不展開
{
  const r = run([
    { pose: 'open', x: 0.5, y: 0.7, frames: 10 },
    { pose: 'open', x: (i, n) => 0.5 + 0.35 * (i / n), y: 0.7, frames: 12 },
    { pose: 'open', x: (i, n) => 0.85 - 0.35 * (i / n), y: 0.7, frames: 12 },
  ]);
  const half = r.maxCharge;
  if (r.events.length) fail('move-cancels-dwell', JSON.stringify(r.events));
  else if (!(half > 0.3 && half < 1)) fail('move-cancels-dwell-charge', `maxCharge=${half}`);
  else pass('move-cancels-dwell', `累積到 ${(half * 100).toFixed(0)}% 後移動 → 取消`);
}
// 握拳移動＝旋轉，不收合、不平移（來回移動、慢慢移也一樣）
{
  const r = run([
    { pose: 'fist', x: (i, n) => 0.25 + 0.5 * (i / n), y: 0.7, frames: 60 },
    { pose: 'fist', x: (i, n) => 0.75 - 0.5 * (i / n), y: 0.7, frames: 60 },
    { pose: 'fist', x: (i, n) => 0.3 + 0.4 * (i / n), y: 0.7, frames: 120 },
  ]);
  if (r.events.length) fail('moving-fist-no-collapse', JSON.stringify(r.events));
  else pass('moving-fist-no-collapse', `maxCharge=${r.maxCharge.toFixed(2)}`);
  const f = run([{ pose: 'fist', x: (i, n) => 0.25 + 0.5 * (i / n), y: 0.7, frames: 60 }]);
  if (!(f.yaw > 1) || Math.abs(f.panX) > 1e-6) fail('moving-fist-rotates', `yaw=${f.yaw.toFixed(3)} panX=${f.panX}`);
  else pass('moving-fist-rotates', `yaw=${f.yaw.toFixed(3)} rad（手移 0.50），panX=0`);
  if (!r.statuses.includes('rotate')) fail('moving-fist-status-rotate', r.statuses.slice(0, 20).join(','));
  else pass('moving-fist-status-rotate');
}
// 握拳開始移動要跟手：移動後 0.25 秒內已轉超過 0.15 rad（含錨點位移補償）
{
  const r = run([
    { pose: 'fist', x: 0.4, y: 0.7, frames: 8 },
    { pose: 'fist', x: (i, n) => 0.4 + 0.25 * (i / n), y: 0.7, frames: 8 },
  ]);
  if (!(r.yaw > 0.15)) fail('fist-rotate-responsive', `0.27s 後 yaw=${r.yaw.toFixed(3)}`);
  else pass('fist-rotate-responsive', `開始移動 0.27 秒 yaw=${r.yaw.toFixed(3)}`);
}
// 握拳旋轉後停住：之後仍可收合
{
  const r = run([
    { pose: 'open', x: 0.5, y: 0.7, frames: 25 },
    { pose: 'fist', x: 0.5, y: 0.7, frames: 8 },
    { pose: 'fist', x: (i, n) => 0.5 + 0.3 * (i / n), y: 0.7, frames: 20 },
    { pose: 'fist', x: 0.8, y: 0.7, frames: 45 },
  ]);
  const t = r.events.map((e) => e.type).join();
  if (t !== 'explode,collapse') fail('fist-rotate-then-hold-collapses', t);
  else pass('fist-rotate-then-hold-collapses', `收合 t=${tsec(r.events[1])}s`);
}
// (d) 冷卻＋需先換姿勢：一直張開不會重複觸發；張開→握拳不會來回亂跳
{
  const r = run([{ pose: 'open', x: 0.5, y: 0.7, frames: 120 }]);
  const exp = r.events.filter((e) => e.type === 'explode');
  if (exp.length !== 1) fail('hold-open-no-repeat', JSON.stringify(r.events.map(tsec)));
  else pass('hold-open-no-repeat', `4 秒內只觸發 1 次（t=${tsec(exp[0])}s）`);
}
{
  const r = run([
    { pose: 'open', x: 0.5, y: 0.7, frames: 20 },
    { pose: 'fist', x: 0.5, y: 0.7, frames: 6 },
    { pose: 'open', x: 0.5, y: 0.7, frames: 6 },
    { pose: 'fist', x: 0.5, y: 0.7, frames: 6 },
  ]);
  const types = r.events.map((e) => e.type);
  if (types.join() !== 'explode') fail('cooldown-no-flipflop', JSON.stringify(r.events.map((e) => [e.type, tsec(e)])));
  else pass('cooldown-no-flipflop', '快速切換只觸發第一次');
  const r2 = run([
    { pose: 'open', x: 0.5, y: 0.7, frames: 20 },
    { pose: 'fist', x: 0.5, y: 0.7, frames: 45 },
  ]);
  const t2 = r2.events.map((e) => e.type).join();
  if (t2 !== 'explode,collapse') fail('collapse-after-cooldown', t2);
  else {
    const gap = (r2.events[1].now - r2.events[0].now) / 1000;
    if (gap < 0.8) fail('collapse-after-cooldown-gap', gap);
    else pass('collapse-after-cooldown', `展開→收合間隔 ${gap.toFixed(2)}s`);
  }
}
// 展開後移動、再停住：可再觸發（移動＝新的意圖）；不移動則不會
{
  const r = run([
    { pose: 'open', x: 0.4, y: 0.7, frames: 30 },
    { pose: 'open', x: (i, n) => 0.4 + 0.3 * (i / n), y: 0.7, frames: 20 },
    { pose: 'open', x: 0.7, y: 0.7, frames: 40 },
  ]);
  const n = r.events.filter((e) => e.type === 'explode').length;
  if (n !== 2) fail('move-releases-latch', JSON.stringify(r.events.map(tsec)));
  else pass('move-releases-latch', '停住→展開、移動後再停住→再觸發');
}
// 偵測較慢（10fps）的裝置：停住計時仍接近實際秒數
{
  const r = run([{ pose: 'open', x: 0.5, y: 0.7, frames: 20 }], { fps: 10 });
  const exp = r.events.filter((e) => e.type === 'explode');
  const t = exp.length ? (exp[0].now - 1000) / 1000 : -1;
  if (exp.length !== 1 || t < HOLD_S || t > 1.2) fail('slow-device-dwell', JSON.stringify(r.events));
  else pass('slow-device-dwell', `10fps → ${t.toFixed(2)}s`);
}
// 遲滯：張開時偶發一幀「食指」不會切成旋轉
{
  const g = createGestureMachine();
  let now = 1000, rotated = 0;
  for (let i = 0; i < 30; i++) {
    now += 1000 / 30;
    const r = g.update({ now, landmarks: makeHand({ pose: i % 8 === 4 ? 'index' : 'open', x: 0.5 + (i % 8 === 4 ? 0.05 : 0) }) });
    if (r.status === 'index') rotated++;
    g.tick(1 / 30);
  }
  if (rotated) fail('one-frame-index-ignored', `index frames=${rotated}`);
  else pass('one-frame-index-ignored');
}

const failed = results.filter((r) => !r.ok);
console.log('\n==== GESTURE UNIT ====');
for (const r of results) console.log(`${r.ok ? 'OK' : 'XX'}  ${r.n}${r.m ? ' — ' + r.m : ''}`);
console.log(failed.length ? `${failed.length} failed` : `all ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
