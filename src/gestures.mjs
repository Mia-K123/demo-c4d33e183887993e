/**
 * 手勢表（每個手勢只做一件事）：
 * - 沒有「抓住」時（張開移動、半開、V、手放著）→ 模型完全不動；V＝休息。
 * - ☝️ 一根手指（食指朝上、其他手指彎起）穩定後移動：
 *   左右 → 旋轉（手往畫面左＝往左轉）；上下 → 平移（上下）。
 *   軸鎖定：一筆先動超過畫面 0.02 才決定主軸，之後只動那一軸；手指停住或換手勢才解鎖。
 * - 🤏 拇指＋食指先捏住，再張開／靠近 → 縮放（只有這個會縮放）。
 * - 🖐 張開手掌停住 0.1 秒 → 展開（已展開就不動；組裝模式＝下一步）。
 * - ✊ 握拳停住 0.1 秒 → 收合（已收合就不動；組裝模式不做事）。握拳不做別的事。
 * 防抖：One Euro 濾波、200 ms 內 70% 姿勢投票、姿勢遲滯、放開倒回 120 ms、無慣性。
 * 座標先換成「使用者在鏡像預覽裡看到的方向」。
 */

// --- 姿勢判定 ---
export const CURL_RATIO = 1.1;
export const PINCH_ENTER = 0.25;   // 拇指尖–食指尖距離 < 手掌大小 × 0.25 才算「捏住」
export const PINCH_EXIT = 0.45;    // 縮放中：距離 > 0.45 且其他手指伸出，才算放開捏合
export const PINCH_FROM_FINGER = 0.15; // 一根手指狀態下要更靠近（< 0.15）才改判捏合（遲滯）
export const VOTE_MS = 200;        // 姿勢投票視窗
export const VOTE_RATIO = 0.7;     // 視窗內 ≥70% 一致才算穩定；否則＝none
// --- 抓住（離合器）---
export const GRAB_MS = 150;        // 姿勢穩定 150 ms 才抓住
export const ANCHOR_MS = 100;      // 抓住後再等 100 ms 才定錨（握拳時手掌中心會跟著動）
export const REWIND_MS = 120;      // 放開時倒回最後 120 ms 的動作（張開手會帶動手掌）
// --- 對應 ---
export const ROT_PER_W = 4.5;      // 旋轉：每 1 個畫面寬 4.5 rad（真機回饋 3.0 太鈍）
export const TILT_PER_H = 2.0;     // （保留常數；一根手指上下改為平移，不再傾斜）
export const AXIS_DEAD = 0.01;     // 一筆先動超過畫面寬／高 0.01 才決定主軸（決定後這 0.01 也補上，不吃掉）
export const FINGER_GRAB_MS = 100; // 一根手指：穩定 100 ms 就抓住
export const FINGER_ANCHOR_MS = 50;// 再等 50 ms 定錨
export const FINGER_TIP_W = 0.5;   // 追蹤點＝手掌中心與食指尖各半
export const OE_FINGER_MINCUTOFF = 2.0, OE_FINGER_BETA = 8; // 一根手指用較少平滑（延遲較小）
export const FINGER_STOP_V = 0.4;  // 手掌速度 < 0.4 手掌大小／秒…
export const FINGER_STOP_MS = 150; // …持續 150 ms＝手指停住 → 解鎖，下一筆重新決定主軸
export const DEAD_HS = 0.04;       // 黏性死區：手掌大小 × 0.04
export const ZOOM_C = 0.1;         // 縮放曲線：zoom = z0 × ((d + C) / (d0 + C))^K
export const ZOOM_K = 1.2;
export const ZOOM_DEADBAND = 0.06; // 捏合距離變化 < ±6% 不反應
export const ZOOM_DB_C = 0.45;     // ±6% 以 (d + 0.45) 計：指尖幾乎相碰時距離小、雜訊相對大（實測靜止抖動最大偏差約 0.02 手掌，帶寬 0.03）
// --- 停住切換 ---
// 張開手掌停住切換（展開／收合、組裝下一步）：
// 用「原始分類」連續判成張開手掌（不等 200 ms 投票），中間有一幀不是就重來
export const HOLD_MS = 100;        // 連續張開手掌 ≥ 0.1 秒
export const HOLD_S = HOLD_MS / 1000;
export const HOLD_FRAMES = 3;      // 且至少 3 幀（15 fps 時約 0.13 秒）
export const STILL_V = 0.5;        // 手掌速度 < 0.5 個手掌大小／秒才算停住（超過就重來）
export const PALM_VEL_MS = 100;    // 停住速度用最近 0.1 秒算
export const VEL_WIN_MS = 300;
export const COOLDOWN_MS = 700;    // 同一手勢觸發後 0.7 秒冷卻；同一次停住只觸發一次，手勢離開才重新武裝
                                   // （張手展開後馬上握拳收合不受影響：冷卻只擋同一個手勢）
export const COOLDOWN_S = COOLDOWN_MS / 1000;
export const REARM_MS = 100;       // 手勢離開＝原始分類連續 0.1 秒不是該手勢（或手離開畫面）
// 一根手指／捏合放開後 0.7 秒內，張手／握拳停住都不觸發（放開時不會順便展開／收合）
// --- 可信度 ---
export const MIN_HS = 0.06;        // 手掌大小 < 0.06（太遠）→ 只提示
export const MIN_SCORE = 0.6;      // 左右手分數 < 0.6 → 只提示
// --- One Euro ---
export const OE_MINCUTOFF = 1.0, OE_BETA = 5, OE_DCUTOFF = 1.0;
export const OE_PINCH_MINCUTOFF = 0.6, OE_PINCH_BETA = 0.5; // 捏合距離（以手掌大小為單位）變化較小，速度項放小，免得指尖抖動被當成縮放

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const FINGERS = [
  { tip: 8, mcp: 5, pip: 6 },    // 食指
  { tip: 12, mcp: 9, pip: 10 },  // 中指
  { tip: 16, mcp: 13, pip: 14 }, // 無名
  { tip: 20, mcp: 17, pip: 18 }, // 小指
];

export function palmCenter(lm) {
  return { x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 };
}
export function indexTip(lm) {
  if (!lm || !lm[8]) return null;
  return { x: lm[8].x, y: lm[8].y };
}
export function handSize(lm) { return D(lm[0], lm[9]) || 1e-3; }
export function applyMirrorX(palm, { facing, camMode } = {}) {
  const mirrored = camMode === 'dual' || facing === 'user';
  if (!mirrored) return { x: palm.x, y: palm.y, mirrored: false };
  return { x: 1 - palm.x, y: palm.y, mirrored: true };
}

function isCurled(lm, f) { return D(lm[f.tip], lm[0]) < D(lm[f.mcp], lm[0]) * CURL_RATIO; }
function isExtended(lm, f) {
  return D(lm[f.tip], lm[0]) > D(lm[f.pip], lm[0]) * 1.12 && D(lm[f.tip], lm[0]) > D(lm[f.mcp], lm[0]) * 1.15;
}

/**
 * 單幀姿勢：pinch > v > index > fist > open，其他＝none。
 * pinch：拇指尖與食指尖 < 手掌大小 × 0.25，且食指沒捲進掌心（握拳不算）。
 * v：食指＋中指伸直、無名指＋小指捲曲。index：只伸食指。fist：≥3 指捲曲。open：四指伸直。
 */
export function classifyPose(lm) {
  if (!lm || lm.length < 21) return { g: 'none', pinchD: 0, nExt: 0, nCurled: 0, curled: [], ext: [] };
  const size = handSize(lm);
  const curled = FINGERS.map((f) => isCurled(lm, f));
  const ext = FINGERS.map((f) => isExtended(lm, f));
  const nCurled = curled.filter(Boolean).length;
  const nExt = ext.filter(Boolean).length;
  const pinchD = D(lm[4], lm[8]) / size;
  const info = { pinchD, nExt, nCurled, curled, ext, size };
  // 一根手指：
  // - 進入：食指伸直、其他三指都沒伸直、其中至少一指彎起（真機回饋：常認不到）
  // - 維持（遲滯）：食指沒彎、中指沒伸直、無名＋小指沒有同時伸直（食指朝鏡頭時也算）
  info.indexLoose = !curled[0] && !ext[1] && !(ext[2] && ext[3]);
  const indexEnter = ext[0] && !ext[1] && !ext[2] && !ext[3] && (curled[1] || curled[2] || curled[3]);
  if (pinchD < PINCH_ENTER && !curled[0]) return { g: 'pinch', ...info };
  if (ext[0] && ext[1] && curled[2] && curled[3]) return { g: 'v', ...info };
  if (indexEnter) return { g: 'index', ...info };
  if (nCurled >= 3) return { g: 'fist', ...info };
  if (nExt >= 4) return { g: 'open', ...info };
  return { g: 'none', ...info };
}

/** One Euro 濾波（Casiez 2012），t 為秒。 */
export function oneEuro({ minCutoff = OE_MINCUTOFF, beta = OE_BETA, dCutoff = OE_DCUTOFF } = {}) {
  let xPrev = null, dxPrev = 0, tPrev = 0;
  const alpha = (cut, dt) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };
  return {
    filter(x, t) {
      if (xPrev == null) { xPrev = x; tPrev = t; dxPrev = 0; return x; }
      const dt = Math.max(1e-3, t - tPrev);
      const dx = (x - xPrev) / dt;
      const edx = dxPrev + alpha(dCutoff, dt) * (dx - dxPrev);
      const cut = minCutoff + beta * Math.abs(edx);
      const out = xPrev + alpha(cut, dt) * (x - xPrev);
      xPrev = out; dxPrev = edx; tPrev = t;
      return out;
    },
    reset() { xPrev = null; dxPrev = 0; },
  };
}

const GRAB_OF = { index: 'finger', pinch: 'zoom' }; // 握拳、V 不再抓住（休息）

export function createGestureMachine() {
  const fx = oneEuro(), fy = oneEuro(), fd = oneEuro({ minCutoff: OE_PINCH_MINCUTOFF, beta: OE_PINCH_BETA });
  const fqx = oneEuro({ minCutoff: OE_FINGER_MINCUTOFF, beta: OE_FINGER_BETA }), fqy = oneEuro({ minCutoff: OE_FINGER_MINCUTOFF, beta: OE_FINGER_BETA });
  const DW = { open: 'explode', fist: 'collapse' };
  function dwReset(all = false) { for (const k in s.dw) { const d = s.dw[k]; d.since = null; d.frames = 0; if (all) { d.latch = false; d.notSince = null; } } }
  const s = {
    hist: [],          // 最近 200 ms 的單幀姿勢 {t,g}
    pose: 'none',      // 穩定姿勢
    poseSince: 0,
    raw: 'none',
    mode: null,        // 'finger' | 'zoom' | null
    axis: null, so: null, lp: null, stillSince: null, // 一根手指：鎖定軸、這一筆起點、上一點、停住起點
    grabAt: 0,         // 抓住的時間
    anchored: false,
    o: null,           // 黏性死區的輸出點
    z0: 1, d0: 0, dOut: 0, zoomOut: null,
    pdSum: 0, pdN: 0,  // 抓住到定錨之間的捏合距離平均（當縮放基準，避免取到單一雜訊值）
    out: [],           // 抓住期間已輸出的動作 {t,dYaw,dPitch,dPanX,dPanY,zoom}
    pendYaw: 0, pendPitch: 0,
    ph: [],            // 手掌中心（濾波後）{t,x,y}，算速度
    rh: [],            // 手掌中心（未濾波）{t,x,y}，算「停住」速度
    hold: 0, cooldownUntil: 0, // cooldownUntil＝抓住放開後的保護期（擋張手／握拳停住）
    dw: { open: { since: null, frames: 0, latch: false, notSince: null, cool: 0 },
          fist: { since: null, frames: 0, latch: false, notSince: null, cool: 0 } },
    qh: [],            // 一根手指追蹤點（未濾波）{t,x,y}
    prevNow: 0,
    lastAction: '',
  };

  function resetFilters() { fx.reset(); fy.reset(); fd.reset(); fqx.reset(); fqy.reset(); s.ph = []; s.rh = []; s.qh = []; }

  /** 放開：倒回最後 REWIND_MS 的動作，模型停在原地。 */
  function release(now, out) {
    if (s.mode) {
      const cut = now - REWIND_MS;
      let zBefore = null, zAfter = false;
      for (const e of s.out) {
        if (e.t <= cut) { if (e.zoom != null) zBefore = e.zoom; continue; }
        s.pendYaw -= e.dYaw || 0; s.pendPitch -= e.dPitch || 0;
        out.dPanX -= e.dPanX || 0; out.dPanY -= e.dPanY || 0;
        if (e.zoom != null) zAfter = true;
      }
      if (s.mode === 'zoom' && zAfter) out.zoomSet = zBefore != null ? zBefore : s.z0;
    }
    s.mode = null; s.anchored = false; s.o = null; s.out = []; s.axis = null; s.so = null; s.lp = null; s.stillSince = null;
  }

  function snapshot(extra = {}) {
    return {
      pose: s.pose, raw: s.raw, status: 'none', mode: s.mode,
      dPanX: 0, dPanY: 0, zoomSet: null,
      charge: 0, chargeLabel: null, triggered: null, lastAction: s.lastAction,
      hold: s.hold, speed: 0, ...extra,
    };
  }

  /** 每幀呼叫：回傳累積的旋轉增量（沒有慣性）。 */
  function tick() {
    const r = { dYaw: s.pendYaw, dPitch: s.pendPitch };
    s.pendYaw = 0; s.pendPitch = 0;
    return r;
  }

  function vote(now, g) {
    s.hist.push({ t: now, g });
    while (s.hist.length > 1 && now - s.hist[0].t > VOTE_MS) s.hist.shift();
    const c = Object.create(null);
    for (const h of s.hist) c[h.g] = (c[h.g] || 0) + 1;
    let best = 'none', n = 0;
    for (const k in c) if (c[k] > n) { best = k; n = c[k]; }
    const stable = n / s.hist.length >= VOTE_RATIO ? best : 'none';
    if (stable !== s.pose) { s.pose = stable; s.poseSince = now; }
    return s.pose;
  }

  function update({ now, landmarks, mirrored = false, ignore = false, zoom = 1, clampZ = (z) => z, score = 1 }) {
    const out = snapshot({ zoom });
    const t = now / 1000;
    const dtHold = s.prevNow ? Math.min(250, Math.max(0, now - s.prevNow)) : 33;
    s.prevNow = now;

    if (!landmarks) {
      release(now, out);
      resetFilters();
      s.hist = []; s.pose = 'none'; s.raw = 'none'; s.hold = 0; dwReset(true);
      out.pose = 'none'; out.raw = 'none'; out.status = 'none';
      return out;
    }
    const hs = handSize(landmarks);
    if (hs < MIN_HS || (Number.isFinite(score) && score < MIN_SCORE)) {
      release(now, out);
      resetFilters();
      s.hist = []; s.pose = 'none'; s.hold = 0; dwReset();
      out.status = 'far';
      return out;
    }

    const cls = classifyPose(landmarks);
    // 遲滯：已是一根手指時，其他手指沒伸直就維持；拇指要更靠近（< 0.15）才改判捏合
    if ((s.pose === 'index' || s.mode === 'finger') && cls.g !== 'index' && cls.indexLoose
      && !(cls.g === 'pinch' && cls.pinchD < PINCH_FROM_FINGER)) cls.g = 'index';
    s.raw = cls.g;
    out.raw = cls.g; out.pinchD = cls.pinchD; out.nExt = cls.nExt; out.nCurled = cls.nCurled;
    const pose = vote(now, cls.g);
    for (const k in s.dw) {
      const d = s.dw[k];
      if (cls.g === k) d.notSince = null; else if (d.notSince == null) d.notSince = now;
      if (d.latch && d.notSince != null && now - d.notSince >= REARM_MS) d.latch = false;
    }
    out.pose = pose;

    let pc = palmCenter(landmarks);
    if (mirrored) pc = { x: 1 - pc.x, y: pc.y };
    const p = { x: fx.filter(pc.x, t), y: fy.filter(pc.y, t) };
    const pd = fd.filter(cls.pinchD, t);
    s.ph.push({ t: now, x: p.x, y: p.y });
    while (s.ph.length > 2 && now - s.ph[1].t >= VEL_WIN_MS) s.ph.shift();
    const h0 = s.ph[0];
    const speed = Math.hypot(p.x - h0.x, p.y - h0.y) / Math.max(0.033, (now - h0.t) / 1000) / hs;
    out.speed = speed;
    // 停住判斷：用「未濾波」手掌中心、最近 0.1 秒的速度（濾波會讓剛開始移動時速度偏低）；
    // 第一幀先算停住；第二幀起用真實速度，移動中的手第二幀就會重來
    s.rh.push({ t: now, x: pc.x, y: pc.y });
    while (s.rh.length > 2 && now - s.rh[1].t >= PALM_VEL_MS) s.rh.shift();
    const hv = s.rh[0];
    const palmV = s.rh.length < 2 ? 0 : Math.hypot(pc.x - hv.x, pc.y - hv.y) / Math.max(0.02, (now - hv.t) / 1000) / hs;
    out.palmV = palmV;
    // 張手／握拳停住：原始分類連續是該手勢＋停住才累積；任何一幀不符就重來
    for (const k in s.dw) {
      const d = s.dw[k];
      if (cls.g === k && palmV < STILL_V) { if (d.since == null) { d.since = now; d.frames = 0; } d.frames += 1; }
      else { d.since = null; d.frames = 0; }
    }
    // 一根手指追蹤點：手掌中心與食指尖混合，較少平滑
    let tip = indexTip(landmarks); if (mirrored) tip = { x: 1 - tip.x, y: tip.y };
    const qr = { x: pc.x + (tip.x - pc.x) * FINGER_TIP_W, y: pc.y + (tip.y - pc.y) * FINGER_TIP_W };
    const q = { x: fqx.filter(qr.x, t), y: fqy.filter(qr.y, t) };
    s.qh.push({ t: now, x: qr.x, y: qr.y });
    while (s.qh.length > 2 && now - s.qh[1].t >= PALM_VEL_MS) s.qh.shift();
    const qv0 = s.qh[0];
    const qV = s.qh.length < 2 ? 0 : Math.hypot(qr.x - qv0.x, qr.y - qv0.y) / Math.max(0.02, (now - qv0.t) / 1000) / hs;

    if (ignore) { release(now, out); s.hold = 0; dwReset(); out.status = pose === 'none' ? 'none' : pose; return out; }

    // --- 放開條件（遲滯：混雜姿勢 none 不放開）---
    if (s.mode) {
      const want = s.mode === 'finger' ? 'index' : 'pinch';
      let drop = pose !== 'none' && pose !== want;
      if (s.mode === 'zoom') {
        // 張開拇指食指會被判成 index／none：仍在縮放；張開整隻手、V、握拳才放開
        drop = pose === 'open' || pose === 'v' || pose === 'fist'
          || (pd > PINCH_EXIT && cls.nExt >= 3);
      }
      if (drop) { release(now, out); s.cooldownUntil = Math.max(s.cooldownUntil, now + COOLDOWN_MS); dwReset(); }
    }

    // --- 抓住 ---
    if (!s.mode && GRAB_OF[pose] && now - s.poseSince >= (pose === 'index' ? FINGER_GRAB_MS : GRAB_MS)) {
      s.mode = GRAB_OF[pose]; s.grabAt = now; s.anchored = false; s.out = []; s.pdSum = 0; s.pdN = 0;
    }

    if (s.mode) {
      s.hold = 0; dwReset();
      if (!s.anchored) { s.pdSum += pd; s.pdN += 1; }
      const anchoredNow = !s.anchored && now - s.grabAt >= (s.mode === 'finger' ? FINGER_ANCHOR_MS : ANCHOR_MS);
      if (anchoredNow) {
        s.anchored = true; s.o = { ...p }; s.so = { ...q }; s.axis = null; s.stillSince = null;
        if (s.mode === 'zoom') { const d = s.pdSum / s.pdN; s.z0 = zoom; s.d0 = d; s.dOut = d; s.zoomOut = zoom; }
      }
      // 只在「確實是抓住姿勢」的幀輸出（轉換中的幀不動）
      const rawOk = s.mode === 'finger' ? cls.g === 'index'
        : (cls.g === 'pinch' || cls.g === 'index' || (cls.curled[1] && cls.curled[2]));
      if (s.anchored && !anchoredNow && rawOk) {
        const e = { t: now };
        if (s.mode === 'zoom') {
          if (Math.abs(pd - s.dOut) / (s.dOut + ZOOM_DB_C) > ZOOM_DEADBAND) {
            s.dOut = pd;
            const z = clampZ(s.z0 * Math.pow((pd + ZOOM_C) / (s.d0 + ZOOM_C), ZOOM_K));
            s.zoomOut = z; out.zoomSet = z; e.zoom = z;
          }
        } else {
          // 一根手指：軸鎖定。停住 150 ms 解鎖並把起點移到目前位置（靜止抖動不會累積成一筆）
          if (qV < FINGER_STOP_V) { if (s.stillSince == null) s.stillSince = now; } else s.stillSince = null;
          const stopped = s.stillSince != null && now - s.stillSince >= FINGER_STOP_MS;
          if (stopped) { s.axis = null; s.so = { ...q }; }
          if (!s.axis) {
            const dx = q.x - s.so.x, dy = q.y - s.so.y;
            // 決定主軸後從起點算起：先動的 0.01 也輸出，不吃掉
            if (Math.max(Math.abs(dx), Math.abs(dy)) > AXIS_DEAD) { s.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'; s.lp = { ...s.so }; }
          }
          if (s.axis) {
            if (s.axis === 'x') {
              const m = q.x - s.lp.x;
              e.dYaw = m * ROT_PER_W; s.pendYaw += e.dYaw;
            } else {
              const m = q.y - s.lp.y;
              e.dPanY = m; out.dPanY += m;
            }
            s.lp = { ...q };
          }
        }
        s.out.push(e);
        while (s.out.length > 1 && now - s.out[0].t > 1000) s.out.shift();
      }
      out.mode = s.mode;
      out.status = !s.anchored ? 'grab' : s.mode === 'finger' ? (s.axis === 'x' ? 'rotate' : s.axis === 'y' ? 'pan' : 'finger') : s.mode;
      out.axis = s.axis;
      return out;
    }

    // --- 張手停住 0.1 秒 → 展開；握拳停住 0.1 秒 → 收合 ---
    const guarded = now < s.cooldownUntil; // 剛放開一根手指／捏合
    const k = cls.g;
    const d = s.dw[k];
    if (d && !guarded && now >= d.cool && !d.latch && d.since != null) {
      s.hold = now - d.since;
      out.hold = s.hold;
      out.charge = Math.min(1, s.hold / HOLD_MS);
      out.chargeLabel = k === 'open' ? '展開' : '收合';
      out.status = k === 'open' ? 'chargeOpen' : 'chargeFist';
      if (s.hold >= HOLD_MS - 1 && d.frames >= HOLD_FRAMES) { // -1 ms：30 fps 三個間隔＝99.99 ms
        out.triggered = DW[k];
        s.lastAction = DW[k]; out.lastAction = DW[k];
        s.hold = 0; d.latch = true; d.cool = now + COOLDOWN_MS; d.since = null; d.frames = 0;
        out.charge = 0; out.chargeLabel = null; out.status = k;
      }
      return out;
    }
    s.hold = 0;
    out.status = pose === 'v' ? 'rest' : pose === 'fist' ? 'fist' : pose === 'open' ? 'open' : pose === 'none' ? 'idle' : 'grab';
    return out;
  }

  return {
    update,
    tick,
    reset: () => { s.mode = null; s.out = []; s.o = null; s.anchored = false; s.hist = []; s.pose = 'none'; s.hold = 0; s.pendYaw = 0; s.pendPitch = 0; resetFilters(); },
    getState: () => ({ ...s, hist: s.hist.slice() }),
  };
}
