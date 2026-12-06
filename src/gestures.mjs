/**
 * 手勢：張開手掌左右／上下移動＝旋轉模型（和只伸食指一樣）；握拳移動＝移動模型；
 * 張開手掌「停住」約 0.5 秒＝展開；握拳停住＝收合；捏合＝縮放。
 * 展開／收合要手停住才會累積，一移動就取消，避免和旋轉／移動衝突。
 * 座標都先換成「使用者在鏡像預覽裡看到的方向」：手往畫面左移＝模型往左轉。
 */

export const HOLD_S = 0.5;
export const COOLDOWN_S = 0.8;
export const VOTE_N = 6;
export const VOTE_NEED = 4;
export const YAW_GAIN = 5.5;
export const PITCH_GAIN = 3.5;
export const ROT_DEADZONE = 0.001;
export const ROT_SMOOTH = 0.35;
export const INERTIA_SMOOTH = 0.18; // 放開後速度朝 0 衰減（比跟隨時更慢，保留慣性）
export const PINCH_MAX = 0.45;
export const CURL_RATIO = 1.1;
export const STILL_R = 0.35;   // 手掌中心離錨點超過「手掌大小 × 此值」就算在移動
export const PAN_SMOOTH = 0.45; // 手掌中心平滑（每 1/60 秒的追隨比例）
export const PAN_DEADZONE = 0.0015;
export const VEL_WIN_S = 0.3;  // 速度用最近 0.3 秒的位移估計（濾掉偵測抖動）
export const MOVE_V = 0.4;    // 速度超過「每秒 0.4 個手掌大小」就算在移動（慢慢移也算）
export const STILL_V = 0.25;  // 移動中：速度低於此值並維持 SETTLE_S 才算停下
export const SETTLE_S = 0.2;   // 移動停下後要先穩定這麼久才重新開始累積
export const FAST_N = 2;       // 食指／捏合要連續幾幀才切換（遲滯，避免一幀誤判）
export const RELEASE_N = 3;    // 觸發後要換別的姿勢幾幀，同一姿勢才能再觸發

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const FINGERS = [
  { tip: 8, mcp: 5, pip: 6 },    // 食指
  { tip: 12, mcp: 9, pip: 10 },  // 中指
  { tip: 16, mcp: 13, pip: 14 }, // 無名
  { tip: 20, mcp: 17, pip: 18 }, // 小指
];

export function palmCenter(lm) {
  return {
    x: (lm[0].x + lm[5].x + lm[17].x) / 3,
    y: (lm[0].y + lm[5].y + lm[17].y) / 3,
  };
}

/** 食指指尖（旋轉用） */
export function indexTip(lm) {
  if (!lm || !lm[8]) return null;
  return { x: lm[8].x, y: lm[8].y };
}

export function applyMirrorX(palm, { facing, camMode } = {}) {
  const mirrored = camMode === 'dual' || facing === 'user';
  if (!mirrored) return { x: palm.x, y: palm.y, mirrored: false };
  return { x: 1 - palm.x, y: palm.y, mirrored: true };
}

function isCurled(lm, f) {
  return D(lm[f.tip], lm[0]) < D(lm[f.mcp], lm[0]) * CURL_RATIO;
}
function isExtended(lm, f) {
  return D(lm[f.tip], lm[0]) > D(lm[f.pip], lm[0]) * 1.12
    && D(lm[f.tip], lm[0]) > D(lm[f.mcp], lm[0]) * 1.15;
}

/**
 * 優先順序：pinch > index > fist > palm。
 * pinch：拇指與食指靠近（食指未捲進掌心，以免握拳被誤判）。
 * index：只伸食指。
 * fist：四指中至少三指捲曲（不理拇指）。
 * palm：四指都伸直。
 */
export function classifyPose(lm) {
  if (!lm || lm.length < 21) {
    return { g: 'none', pinchD: 0, nExt: 0, nCurled: 0, curled: [], ext: [] };
  }
  const size = D(lm[0], lm[9]) || 1e-3;
  const curled = FINGERS.map((f) => isCurled(lm, f));
  const ext = FINGERS.map((f) => isExtended(lm, f));
  const nCurled = curled.filter(Boolean).length;
  const nExt = ext.filter(Boolean).length;
  const pinchD = D(lm[4], lm[8]) / size;
  const info = { pinchD, nExt, nCurled, curled, ext, thumbOut: D(lm[4], lm[17]) / size > 0.9 };

  if (pinchD < PINCH_MAX && !curled[0]) return { g: 'pinch', ...info };
  if (ext[0] && nExt === 1) return { g: 'index', ...info };
  if (nCurled >= 3) return { g: 'fist', ...info };
  if (nExt >= 4) return { g: 'open', ...info };
  return { g: 'move', ...info };
}

function majority(votes) {
  if (!votes.length) return 'none';
  const c = Object.create(null);
  for (const g of votes) c[g] = (c[g] || 0) + 1;
  const ranked = Object.entries(c).sort((a, b) => b[1] - a[1]);
  const [best, n] = ranked[0];
  if ((best === 'open' || best === 'fist') && n >= VOTE_NEED) return best;
  return 'move';
}

function smoothToward(cur, target, dt, rate) {
  const k = 1 - Math.pow(1 - rate, Math.max(0, dt) * 60);
  return cur + (target - cur) * k;
}

export function createGestureMachine() {
  const s = {
    pose: 'none',
    raw: 'none',
    votes: [],
    prevTip: null,
    prevNow: 0,
    hold: 0,
    holdPose: null,
    cooldownUntil: 0,
    pinchRef: null,
    velX: 0,
    velY: 0,
    targetVelX: 0,
    targetVelY: 0,
    indexLive: false,
    lastAction: '',
    lastActionAt: 0,
    nExt: 0,
    nCurled: 0,
    pinchD: 0,
    yawKick: 0,      // 張開手掌剛開始移動時，把錨點到現在的位移一次補成旋轉
    pitchKick: 0,
    fastRaw: null,
    fastN: 0,
    sm: null,        // 平滑後的手掌中心
    hist: [],        // 最近的平滑中心 {t,x,y}
    anchor: null,    // 停住判定的錨點
    moving: false,   // 張開手掌正在移動（移動模型）
    stillFor: 0,
    latch: null,     // 剛觸發過的姿勢：要先換姿勢才能再觸發
    releaseN: 0,
  };

  function resetAll({ keepInertia = false } = {}) {
    s.pose = 'none';
    s.raw = 'none';
    s.votes = [];
    s.prevTip = null;
    s.prevNow = 0;
    s.hold = 0;
    s.holdPose = null;
    s.pinchRef = null;
    s.indexLive = false;
    s.targetVelX = 0;
    s.targetVelY = 0;
    s.fastRaw = null;
    s.fastN = 0;
    s.sm = null;
    s.hist = [];
    s.anchor = null;
    s.moving = false;
    s.stillFor = 0;
    // latch 不在這裡清：偵測偶爾掉一幀不算「放開」，由 update 計數
    if (!keepInertia) {
      s.velX = 0;
      s.velY = 0;
    }
  }

  function snapshot(outExtra = {}) {
    return {
      pose: s.pose,
      raw: s.raw,
      status: 'none',
      dYaw: 0,
      dPitch: 0,
      dPanX: 0,
      dPanY: 0,
      moving: false,
      zoom: 1,
      charge: 0,
      chargeLabel: null,
      triggered: null,
      lastAction: s.lastAction,
      nExt: s.nExt,
      nCurled: s.nCurled,
      pinchD: s.pinchD,
      hold: s.hold,
      velX: s.velX,
      velY: s.velY,
      ...outExtra,
    };
  }

  /** 每幀呼叫（約 60fps）：把速度平滑後換成角度增量，放開後帶慣性。 */
  function tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return { dYaw: 0, dPitch: 0, velX: s.velX, velY: s.velY };
    dt = Math.min(0.08, dt);
    const rate = s.indexLive ? ROT_SMOOTH : INERTIA_SMOOTH;
    s.velX = smoothToward(s.velX, s.targetVelX, dt, rate);
    s.velY = smoothToward(s.velY, s.targetVelY, dt, rate);
    if (!s.indexLive && Math.hypot(s.velX, s.velY) < 1e-4) {
      s.velX = 0;
      s.velY = 0;
    }
    const kx = s.yawKick, ky = s.pitchKick;
    s.yawKick = 0; s.pitchKick = 0;
    return { dYaw: s.velX * dt + kx, dPitch: s.velY * dt + ky, velX: s.velX, velY: s.velY };
  }

  function update({ now, landmarks, mirrored = false, ignore = false, zoom = 1, clampZ = (z) => z }) {
    const dt = s.prevNow ? Math.max(0.016, Math.min(0.08, (now - s.prevNow) / 1000)) : 1 / 30;
    // 停住計時用實際經過時間（偵測較慢的裝置也約 0.5 秒），但單次最多算 0.25 秒以免卡頓時瞬間觸發
    const dtHold = s.prevNow ? Math.max(0.016, Math.min(0.25, (now - s.prevNow) / 1000)) : 1 / 30;
    const out = snapshot({ zoom });

    if (!landmarks) {
      resetAll({ keepInertia: true });
      if (s.latch && ++s.releaseN >= RELEASE_N) { s.latch = null; s.releaseN = 0; }
      s.prevNow = now;
      out.pose = 'none';
      out.raw = 'none';
      out.status = 'none';
      return out;
    }

    const cls = classifyPose(landmarks);
    s.raw = cls.g;
    s.nExt = cls.nExt;
    s.nCurled = cls.nCurled;
    s.pinchD = cls.pinchD;
    out.raw = cls.g;
    out.nExt = cls.nExt;
    out.nCurled = cls.nCurled;
    out.pinchD = cls.pinchD;

    // 旋轉／捏合：看到姿態立刻生效，不走多數決。張開／握拳才投票。
    // 食指／捏合要連續 FAST_N 幀才切過去（已在該姿勢則立即沿用）
    let pose;
    if (cls.g === 'pinch' || cls.g === 'index') {
      s.fastN = s.fastRaw === cls.g ? s.fastN + 1 : 1;
      s.fastRaw = cls.g;
      if (s.fastN >= FAST_N || s.pose === cls.g) { pose = cls.g; s.votes = []; }
      else pose = 'move';
    } else {
      s.fastRaw = null;
      s.fastN = 0;
      s.votes.push(cls.g === 'open' || cls.g === 'fist' ? cls.g : 'move');
      if (s.votes.length > VOTE_N) s.votes.shift();
      pose = majority(s.votes);
    }
    s.pose = pose;
    out.pose = pose;
    const rawCat = cls.g === 'open' || cls.g === 'fist' ? cls.g : 'other';
    if (s.latch) {
      if (rawCat !== s.latch) { s.releaseN += 1; if (s.releaseN >= RELEASE_N) { s.latch = null; s.releaseN = 0; } }
      else s.releaseN = 0;
    }

    // 平滑後的手掌中心（已處理鏡像），用來判斷移動／停住
    let pc = palmCenter(landmarks);
    if (mirrored) pc = { x: 1 - pc.x, y: pc.y };
    const prevSm = s.sm;
    if (!s.sm) s.sm = { x: pc.x, y: pc.y };
    else {
      const k = 1 - Math.pow(1 - PAN_SMOOTH, dt * 60);
      s.sm = { x: s.sm.x + (pc.x - s.sm.x) * k, y: s.sm.y + (pc.y - s.sm.y) * k };
    }
    const handSize = Math.hypot(landmarks[0].x - landmarks[9].x, landmarks[0].y - landmarks[9].y) || 0.15;
    s.hist.push({ t: now, x: s.sm.x, y: s.sm.y });
    while (s.hist.length > 2 && now - s.hist[1].t >= VEL_WIN_S * 1000) s.hist.shift();
    const h0 = s.hist[0], win = Math.max(dt, (now - h0.t) / 1000);
    const vel = Math.hypot(s.sm.x - h0.x, s.sm.y - h0.y) / win / handSize; // 每秒幾個手掌大小
    out.speed = vel;

    let tip = indexTip(landmarks) || palmCenter(landmarks);
    if (mirrored) tip = { x: 1 - tip.x, y: tip.y };

    if (ignore) {
      s.hold = 0;
      s.holdPose = null;
      s.indexLive = false;
      s.targetVelX = 0;
      s.targetVelY = 0;
      s.prevTip = tip;
      s.prevNow = now;
      out.status = pose === 'none' ? 'none' : pose;
      return out;
    }

    const cooling = now < s.cooldownUntil;

    if (pose === 'pinch') {
      s.hold = 0;
      s.holdPose = null;
      s.indexLive = false;
      s.targetVelX = 0;
      s.targetVelY = 0;
      s.prevTip = tip;
      s.prevNow = now;
      if (!s.pinchRef) s.pinchRef = { d: Math.max(0.12, cls.pinchD), z: zoom };
      out.zoom = clampZ(s.pinchRef.z * Math.pow(Math.max(0.05, cls.pinchD) / s.pinchRef.d, 0.9));
      out.status = 'pinch';
      return out;
    }
    s.pinchRef = null;

    if (pose === 'index') {
      s.hold = 0;
      s.holdPose = null;
      s.indexLive = true;
      const dx = s.prevTip ? tip.x - s.prevTip.x : 0;
      const dy = s.prevTip ? tip.y - s.prevTip.y : 0;
      s.prevTip = tip;
      s.prevNow = now;
      const lx = Math.abs(dx) > ROT_DEADZONE ? dx : 0;
      const ly = Math.abs(dy) > ROT_DEADZONE ? dy : 0;
      s.targetVelX = (lx / dt) * YAW_GAIN;
      s.targetVelY = (ly / dt) * PITCH_GAIN;
      out.status = 'index';
      out.velX = s.targetVelX;
      out.velY = s.targetVelY;
      return out;
    }

    // 離開食指：目標速度歸零，tick 以慣性把剩餘速度帶完
    s.indexLive = false;
    s.targetVelX = 0;
    s.targetVelY = 0;
    s.prevTip = tip;
    s.prevNow = now;

    const want = (pose === 'open' || pose === 'fist') ? pose : null;
    if (!want) { s.anchor = null; s.moving = false; s.stillFor = 0; }
    else {
      if (!s.anchor) { s.anchor = { ...s.sm }; s.stillFor = 0; }
      if (!s.moving) {
        const off = Math.hypot(s.sm.x - s.anchor.x, s.sm.y - s.anchor.y);
        if (off > handSize * STILL_R || (vel > MOVE_V && now - h0.t >= VEL_WIN_S * 500)) {
          // 開始移動：取消展開／收合的累積
          s.moving = true;
          s.stillFor = 0;
          s.latch = null; // 移動過再停住＝新的意圖，可再觸發
          // 已累積的位移一次補上：張開手掌＝旋轉，握拳＝移動模型
          const ox = s.sm.x - s.anchor.x, oy = s.sm.y - s.anchor.y;
          if (want === 'open') { s.yawKick += ox * YAW_GAIN; s.pitchKick += oy * PITCH_GAIN; }
          else { out.dPanX = ox; out.dPanY = oy; }
        }
      } else {
        const dx = prevSm ? s.sm.x - prevSm.x : 0, dy = prevSm ? s.sm.y - prevSm.y : 0;
        const lx = Math.abs(dx) > PAN_DEADZONE ? dx : 0, ly = Math.abs(dy) > PAN_DEADZONE ? dy : 0;
        if (want === 'open') {
          // 張開手掌移動＝旋轉：和只伸食指同一套增益與慣性
          s.indexLive = true;
          s.targetVelX = (lx / dt) * YAW_GAIN;
          s.targetVelY = (ly / dt) * PITCH_GAIN;
          out.velX = s.targetVelX;
          out.velY = s.targetVelY;
        } else {
          out.dPanX = lx;
          out.dPanY = ly;
        }
        s.stillFor = vel < STILL_V ? s.stillFor + dtHold : 0;
        if (s.stillFor >= SETTLE_S) { s.moving = false; s.anchor = { ...s.sm }; s.stillFor = 0; }
      }
      if (s.moving) { s.hold = 0; s.holdPose = null; }
    }
    out.moving = s.moving;

    const canHold = want && !cooling && !s.moving && s.latch !== want;
    if (canHold) {
      if (s.holdPose === want) s.hold += dtHold;
      else { s.holdPose = want; s.hold = dtHold; }
    } else {
      s.hold = 0;
      s.holdPose = null;
    }

    if (canHold && s.hold > 0) {
      out.charge = Math.min(1, s.hold / HOLD_S);
      out.chargeLabel = want === 'open' ? '展開' : '收合';
      out.status = want === 'open' ? 'chargeOpen' : 'chargeFist';
      if (s.hold >= HOLD_S) {
        out.triggered = want === 'open' ? 'explode' : 'collapse';
        s.lastAction = out.triggered;
        s.lastActionAt = now;
        s.hold = 0;
        s.holdPose = null;
        s.votes = [];
        s.latch = want;
        s.releaseN = 0;
        s.cooldownUntil = now + COOLDOWN_S * 1000;
        out.charge = 0;
        out.chargeLabel = null;
        out.status = want;
        out.lastAction = s.lastAction;
      }
    } else if (s.moving) {
      out.status = want === 'open' ? 'rotate' : 'pan';
    } else {
      out.status = pose === 'none' ? 'none' : pose;
    }

    out.hold = s.hold;
    return out;
  }

  return {
    update,
    tick,
    reset: () => resetAll({ keepInertia: false }),
    getState: () => ({ ...s, votes: s.votes.slice() }),
  };
}
