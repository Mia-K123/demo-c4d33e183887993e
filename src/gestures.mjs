/**
 * 手勢表（每個手勢只做一件事）：
 * - 沒有「抓住」時（張開移動、半開、只伸食指、手放著）→ 模型完全不動；只伸食指＝休息。
 * - ✊ 握拳穩定後移動 → 旋轉（手往畫面左＝往左轉）、上下＝傾斜。
 * - 🤏 拇指＋食指先捏住，再張開／靠近 → 縮放（只有這個會縮放）。
 * - ✌️ 食指＋中指（V）移動 → 平移。
 * - 🖐 張開手掌停住 0.6 秒 → 切換展開／收合。手掌不做別的事；握拳停住不做事。
 * 防抖：One Euro 濾波、黏性死區、200 ms 內 70% 姿勢投票、放開倒回 120 ms、無慣性。
 * 所有門檻都用毫秒與「手掌大小」（手腕到中指根），不用幀數或像素。
 * 座標先換成「使用者在鏡像預覽裡看到的方向」。
 */

// --- 姿勢判定 ---
export const CURL_RATIO = 1.1;
export const PINCH_ENTER = 0.25;   // 拇指尖–食指尖距離 < 手掌大小 × 0.25 才算「捏住」
export const PINCH_EXIT = 0.45;    // 縮放中：距離 > 0.45 且其他手指伸出，才算放開捏合
export const VOTE_MS = 200;        // 姿勢投票視窗
export const VOTE_RATIO = 0.7;     // 視窗內 ≥70% 一致才算穩定；否則＝none
// --- 抓住（離合器）---
export const GRAB_MS = 150;        // 姿勢穩定 150 ms 才抓住
export const ANCHOR_MS = 100;      // 抓住後再等 100 ms 才定錨（握拳時手掌中心會跟著動）
export const REWIND_MS = 120;      // 放開時倒回最後 120 ms 的動作（張開手會帶動手掌）
// --- 對應 ---
export const ROT_PER_W = 3.0;      // 旋轉：每 1 個畫面寬 3.0 rad
export const TILT_PER_H = 2.0;     // 傾斜：每 1 個畫面高 2.0 rad（角度上限由畫面端限制）
export const DEAD_HS = 0.04;       // 黏性死區：手掌大小 × 0.04
export const ZOOM_C = 0.1;         // 縮放曲線：zoom = z0 × ((d + C) / (d0 + C))^K
export const ZOOM_K = 1.2;
export const ZOOM_DEADBAND = 0.06; // 捏合距離變化 < ±6% 不反應
export const ZOOM_DB_C = 0.45;     // ±6% 以 (d + 0.45) 計：指尖幾乎相碰時距離小、雜訊相對大（實測靜止抖動最大偏差約 0.02 手掌，帶寬 0.03）
// --- 停住切換 ---
export const HOLD_MS = 600;
export const HOLD_S = HOLD_MS / 1000;
export const STILL_V = 0.25;       // 手掌速度 < 0.25 個手掌大小／秒才累積
export const MOVE_V = 0.4;         // > 0.4 立刻歸零
export const VEL_WIN_MS = 300;
export const COOLDOWN_MS = 1000;
export const COOLDOWN_S = COOLDOWN_MS / 1000;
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
  if (pinchD < PINCH_ENTER && !curled[0]) return { g: 'pinch', ...info };
  if (ext[0] && ext[1] && curled[2] && curled[3]) return { g: 'v', ...info };
  if (ext[0] && nExt === 1) return { g: 'index', ...info };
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

const GRAB_OF = { fist: 'rotate', v: 'pan', pinch: 'zoom' };

export function createGestureMachine() {
  const fx = oneEuro(), fy = oneEuro(), fd = oneEuro({ minCutoff: OE_PINCH_MINCUTOFF, beta: OE_PINCH_BETA });
  const s = {
    hist: [],          // 最近 200 ms 的單幀姿勢 {t,g}
    pose: 'none',      // 穩定姿勢
    poseSince: 0,
    raw: 'none',
    mode: null,        // 'rotate' | 'pan' | 'zoom' | null
    grabAt: 0,         // 抓住的時間
    anchored: false,
    o: null,           // 黏性死區的輸出點
    z0: 1, d0: 0, dOut: 0, zoomOut: null,
    pdSum: 0, pdN: 0,  // 抓住到定錨之間的捏合距離平均（當縮放基準，避免取到單一雜訊值）
    out: [],           // 抓住期間已輸出的動作 {t,dYaw,dPitch,dPanX,dPanY,zoom}
    pendYaw: 0, pendPitch: 0,
    ph: [],            // 手掌中心（濾波後）{t,x,y}，算速度
    hold: 0, cooldownUntil: 0, latch: false,
    prevNow: 0,
    lastAction: '',
  };

  function resetFilters() { fx.reset(); fy.reset(); fd.reset(); s.ph = []; }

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
    s.mode = null; s.anchored = false; s.o = null; s.out = [];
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
    if (s.latch && s.pose !== 'open') s.latch = false;

    if (!landmarks) {
      release(now, out);
      resetFilters();
      s.hist = []; s.pose = 'none'; s.raw = 'none'; s.hold = 0; s.latch = false;
      out.pose = 'none'; out.raw = 'none'; out.status = 'none';
      return out;
    }
    const hs = handSize(landmarks);
    if (hs < MIN_HS || (Number.isFinite(score) && score < MIN_SCORE)) {
      release(now, out);
      resetFilters();
      s.hist = []; s.pose = 'none'; s.hold = 0;
      out.status = 'far';
      return out;
    }

    const cls = classifyPose(landmarks);
    s.raw = cls.g;
    out.raw = cls.g; out.pinchD = cls.pinchD; out.nExt = cls.nExt; out.nCurled = cls.nCurled;
    const pose = vote(now, cls.g);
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

    if (ignore) { release(now, out); s.hold = 0; out.status = pose === 'none' ? 'none' : pose; return out; }

    // --- 放開條件（遲滯：混雜姿勢 none 不放開）---
    if (s.mode) {
      const want = s.mode === 'rotate' ? 'fist' : s.mode === 'pan' ? 'v' : 'pinch';
      let drop = pose !== 'none' && pose !== want;
      if (s.mode === 'zoom') {
        // 張開拇指食指會被判成 index／none：仍在縮放；張開整隻手、V、握拳才放開
        drop = pose === 'open' || pose === 'v' || pose === 'fist'
          || (pd > PINCH_EXIT && cls.nExt >= 3);
      }
      if (drop) release(now, out);
    }

    // --- 抓住 ---
    if (!s.mode && GRAB_OF[pose] && now - s.poseSince >= GRAB_MS) {
      s.mode = GRAB_OF[pose]; s.grabAt = now; s.anchored = false; s.out = []; s.pdSum = 0; s.pdN = 0;
    }

    if (s.mode) {
      s.hold = 0;
      if (!s.anchored) { s.pdSum += pd; s.pdN += 1; }
      const anchoredNow = !s.anchored && now - s.grabAt >= ANCHOR_MS;
      if (anchoredNow) {
        s.anchored = true; s.o = { ...p };
        if (s.mode === 'zoom') { const d = s.pdSum / s.pdN; s.z0 = zoom; s.d0 = d; s.dOut = d; s.zoomOut = zoom; }
      }
      // 只在「確實是抓住姿勢」的幀輸出（轉換中的幀不動）
      const rawOk = s.mode === 'rotate' ? cls.g === 'fist'
        : s.mode === 'pan' ? cls.g === 'v'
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
          const dz = DEAD_HS * hs;
          const dx = p.x - s.o.x, dy = p.y - s.o.y, dist = Math.hypot(dx, dy);
          if (dist > dz) {
            const k = (dist - dz) / dist;
            const mx = dx * k, my = dy * k;
            s.o = { x: s.o.x + mx, y: s.o.y + my };
            if (s.mode === 'rotate') {
              e.dYaw = mx * ROT_PER_W; e.dPitch = my * TILT_PER_H;
              s.pendYaw += e.dYaw; s.pendPitch += e.dPitch;
            } else {
              e.dPanX = mx; e.dPanY = my;
              out.dPanX += mx; out.dPanY += my;
            }
          }
        }
        s.out.push(e);
        while (s.out.length > 1 && now - s.out[0].t > 1000) s.out.shift();
      }
      out.mode = s.mode;
      out.status = s.anchored ? s.mode : 'grab';
      return out;
    }

    // --- 張開手掌停住 → 切換展開／收合 ---
    const cooling = now < s.cooldownUntil;
    if (pose === 'open' && !cooling && !s.latch) {
      if (speed > MOVE_V) s.hold = 0;
      else if (speed < STILL_V) s.hold += dtHold;
      out.hold = s.hold;
      if (s.hold > 0) {
        out.charge = Math.min(1, s.hold / HOLD_MS);
        out.chargeLabel = '切換';
        out.status = 'chargeOpen';
      } else out.status = 'open';
      if (s.hold >= HOLD_MS) {
        out.triggered = 'toggle';
        s.lastAction = 'toggle'; out.lastAction = 'toggle';
        s.hold = 0; s.latch = true; s.cooldownUntil = now + COOLDOWN_MS;
        out.charge = 0; out.chargeLabel = null; out.status = 'open';
      }
      return out;
    }
    s.hold = 0;
    out.status = pose === 'index' ? 'rest' : pose === 'open' ? 'open' : pose === 'none' ? 'idle' : 'grab';
    return out;
  }

  return {
    update,
    tick,
    reset: () => { s.mode = null; s.out = []; s.o = null; s.anchored = false; s.hist = []; s.pose = 'none'; s.hold = 0; s.pendYaw = 0; s.pendPitch = 0; resetFilters(); },
    getState: () => ({ ...s, hist: s.hist.slice() }),
  };
}
