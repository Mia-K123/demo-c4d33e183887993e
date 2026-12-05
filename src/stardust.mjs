/**
 * 星空效果：背後緩慢旋轉的粒子星系、伺服器周圍漂浮的光點、展開／收合時沿零件路徑的光流。
 * 三套粒子各一個 draw call；加法混合、柔邊圓點、閃爍。數量依裝置調整（手機約 3k、桌機約 10k）。
 */
import * as THREE from 'three';

const COMMON_FRAG = /* glsl */`
  varying vec3 vColor; varying float vA;
  void main() {
    vec2 d = gl_PointCoord - 0.5; float r = length(d);
    if (r > 0.5) discard;
    float core = smoothstep(0.5, 0.0, r);
    float a = pow(core, 1.6) * vA;
    gl_FragColor = vec4(vColor * a, a);
  }`;

// 淡紫藍 → 粉白，少量金色
const PALETTE = [
  [0.62, 0.58, 1.0], [0.78, 0.6, 1.0], [1.0, 0.72, 0.92], [1.0, 0.9, 0.98], [0.55, 0.7, 1.0],
];
const GOLD = [1.0, 0.82, 0.45];

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function pick(r, gold = 0.05) {
  if (r() < gold) return GOLD;
  const a = PALETTE[Math.floor(r() * PALETTE.length)], b = PALETTE[Math.floor(r() * PALETTE.length)], t = r();
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function mat(vertexShader, uniforms) {
  return new THREE.ShaderMaterial({ vertexShader, fragmentShader: COMMON_FRAG, uniforms, transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
}

export function createStardust({ scene, pivot, isTouch = false, pixelRatio = 1 }) {
  const N = isTouch ? { galaxy: 2200, motes: 450, stream: 500 } : { galaxy: 7600, motes: 1200, stream: 1500 };
  const px = { value: pixelRatio };
  const time = { value: 0 };
  const r = rng(1225);

  // ---- 1) 星系：三條旋臂＋外圍星點＋少量大顆散景 ----
  const G = N.galaxy;
  const gA = new Float32Array(G * 4), gC = new Float32Array(G * 3), gS = new Float32Array(G * 2);
  for (let i = 0; i < G; i++) {
    const field = r() < 0.22; // 外圍星點
    let rad, ang, y;
    if (field) { rad = 4 + r() * 9; ang = r() * Math.PI * 2; y = (r() - 0.5) * 9; }
    else {
      const arm = Math.floor(r() * 3);
      rad = 0.2 + Math.pow(r(), 0.9) * 7.0;
      ang = arm * (Math.PI * 2 / 3) + rad * 0.75 + (r() - 0.5) * (0.9 / (0.4 + rad * 0.25));
      y = (r() - 0.5) * (0.5 + rad * 0.06) * (r() < 0.5 ? 1 : 0.4);
    }
    const bokeh = !field && r() < (isTouch ? 0.06 : 0.04); // 大顆柔光，形成星雲感
    gA.set([rad, ang, y, field ? 1 : 0], i * 4);
    const c = pick(r, field ? 0.02 : 0.06);
    const inner = Math.max(0, 1 - rad / 2.2); // 中心偏粉白、較亮
    gC.set([c[0] + (1 - c[0]) * inner * 0.6, c[1] + (1 - c[1]) * inner * 0.5, c[2] + (1 - c[2]) * inner * 0.5], i * 3);
    gS.set([bokeh ? 160 + r() * 220 : (field ? 6 + r() * 8 : 9 + r() * 15) * (1 + inner * 1.5), r()], i * 2);
  }
  const gGeo = new THREE.BufferGeometry();
  gGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(G * 3), 3));
  gGeo.setAttribute('aOrbit', new THREE.BufferAttribute(gA, 4));
  gGeo.setAttribute('aColor', new THREE.BufferAttribute(gC, 3));
  gGeo.setAttribute('aSize', new THREE.BufferAttribute(gS, 2));
  const gU = { uTime: time, uPx: px, uOpacity: { value: 1 } };
  const galaxy = new THREE.Points(gGeo, mat(/* glsl */`
    attribute vec4 aOrbit; attribute vec3 aColor; attribute vec2 aSize;
    uniform float uTime, uPx, uOpacity; varying vec3 vColor; varying float vA;
    void main() {
      float rad = aOrbit.x, field = aOrbit.w;
      float ang = aOrbit.y + uTime * (field > 0.5 ? 0.004 : 0.045 / (0.6 + rad * 0.35)); // 內圈轉得快
      vec3 p = vec3(cos(ang) * rad, aOrbit.z, sin(ang) * rad);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      float big = step(40.0, aSize.x);
      float tw = 0.55 + 0.45 * sin(uTime * (1.2 + aSize.y * 2.5) + aSize.y * 40.0);
      vColor = aColor; vA = uOpacity * mix(tw, 0.13, big);
      gl_PointSize = aSize.x * uPx / max(1.0, -mv.z) * 2.6;
    }`, gU));
  galaxy.frustumCulled = false;
  galaxy.renderOrder = -1;
  const galaxyRoot = new THREE.Group();
  galaxyRoot.position.set(0, -0.2, -4.2);
  galaxyRoot.rotation.set(-0.72, 0, 0.42); // 斜看的星系盤，旋臂看得出來 // 斜看的星系盤
  galaxyRoot.add(galaxy);
  scene.add(galaxyRoot);

  // ---- 2) 伺服器周圍漂浮的光點（跟著模型移動／旋轉）----
  const M = N.motes;
  const mP = new Float32Array(M * 3), mC = new Float32Array(M * 3), mS = new Float32Array(M * 2);
  for (let i = 0; i < M; i++) {
    mP.set([(r() - 0.5) * 2, r(), (r() - 0.5) * 2], i * 3); // 單位方塊，shader 內依 uBox 放大
    mC.set(pick(r, 0.12), i * 3);
    mS.set([5 + r() * 9, r()], i * 2);
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mP, 3));
  mGeo.setAttribute('aColor', new THREE.BufferAttribute(mC, 3));
  mGeo.setAttribute('aSize', new THREE.BufferAttribute(mS, 2));
  const mU = { uTime: time, uPx: px, uOpacity: { value: 1 }, uCam: { value: 0 }, uBox: { value: new THREE.Vector3(1.6, 1.2, 1.2) } };
  const motes = new THREE.Points(mGeo, mat(/* glsl */`
    attribute vec3 aColor; attribute vec2 aSize;
    uniform float uTime, uPx, uOpacity, uCam; uniform vec3 uBox; varying vec3 vColor; varying float vA;
    void main() {
      float s = aSize.y;
      vec3 p = position;
      p.y = fract(p.y + uTime * (0.015 + s * 0.03));            // 緩慢上飄、循環
      p.x += sin(uTime * 0.35 + s * 31.0) * 0.08; p.z += cos(uTime * 0.3 + s * 17.0) * 0.08;
      vec3 w = vec3(p.x * uBox.x, p.y * uBox.y * 1.6 - 0.15, p.z * uBox.z);
      vec4 mv = modelViewMatrix * vec4(w, 1.0);
      gl_Position = projectionMatrix * mv;
      float edge = smoothstep(0.0, 0.15, p.y) * smoothstep(1.0, 0.8, p.y);  // 上下淡入淡出
      // 開相機時（背景是實景、常偏亮）改成偏白金並提亮，避免在亮背景上變成灰點
      vColor = mix(aColor, vec3(1.0, 0.93, 0.8), uCam) * (1.0 + uCam * 1.5); vA = uOpacity * edge * (0.45 + 0.55 * sin(uTime * (1.5 + s * 3.0) + s * 50.0) * 0.5 + 0.3);
      gl_PointSize = aSize.x * uPx / max(0.5, -mv.z) * 2.4;
    }`, mU));
  motes.frustumCulled = false;
  pivot.add(motes);

  // ---- 3) 展開／收合時沿零件路徑的光流 ----
  const S = N.stream;
  const sGeo = new THREE.BufferGeometry();
  const sA = new Float32Array(S * 3), sB = new Float32Array(S * 3), sJ = new Float32Array(S * 4), sC = new Float32Array(S * 3);
  sGeo.setAttribute('position', new THREE.BufferAttribute(sA, 3));
  sGeo.setAttribute('aTo', new THREE.BufferAttribute(sB, 3));
  sGeo.setAttribute('aJit', new THREE.BufferAttribute(sJ, 4));
  sGeo.setAttribute('aColor', new THREE.BufferAttribute(sC, 3));
  const sU = { uTime: time, uPx: px, uOpacity: { value: 1 }, uCam: { value: 0 }, uExplode: { value: 0 }, uBurst: { value: 0 } };
  const stream = new THREE.Points(sGeo, mat(/* glsl */`
    attribute vec3 aTo; attribute vec4 aJit; attribute vec3 aColor;
    uniform float uTime, uPx, uOpacity, uCam, uExplode, uBurst; varying vec3 vColor; varying float vA;
    void main() {
      float u = aJit.w;                                   // 沿路徑的位置 0..1（1＝零件目前位置）
      float head = uExplode;
      vec3 p = mix(position, aTo, head * u);
      vec3 j = aJit.xyz * (0.35 + 1.6 * uBurst * (1.0 - u * 0.5));  // 光流向外散開
      p += j + vec3(0.0, sin(uTime * 2.0 + u * 20.0) * 0.01, 0.0);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      float trail = pow(u, 1.6);
      vColor = mix(aColor, vec3(1.0, 0.93, 0.8), uCam) * (1.5 + uCam * 1.5); vA = uOpacity * uBurst * (0.35 + 0.65 * trail);
      gl_PointSize = (6.0 + 16.0 * trail) * uPx / max(0.5, -mv.z) * 1.8 * (0.6 + 0.4 * uBurst);
    }`, sU));
  stream.frustumCulled = false;
  stream.material.depthTest = false; // 光流穿過零件縫隙也看得到
  stream.renderOrder = 2;
  stream.visible = false;
  pivot.add(stream);

  /** tracks: [{ from: Vector3, to: Vector3, size }]，pivot 座標（收合 → 展開的零件中心） */
  function setTracks(tracks) {
    const T = tracks.filter((t) => t.from.distanceTo(t.to) > 0.02);
    if (!T.length) return;
    const tot = T.reduce((a, t) => a + Math.sqrt(t.from.distanceTo(t.to)), 0);
    let i = 0;
    for (const t of T) {
      const n = Math.max(4, Math.round(S * Math.sqrt(t.from.distanceTo(t.to)) / tot));
      for (let k = 0; k < n && i < S; k++, i++) {
        const s = t.size * 0.35;
        sA.set([t.from.x, t.from.y, t.from.z], i * 3); sB.set([t.to.x, t.to.y, t.to.z], i * 3);
        sJ.set([(r() - 0.5) * s, (r() - 0.5) * s * 0.6, (r() - 0.5) * s, Math.pow(r(), 0.7)], i * 4);
        sC.set(pick(r, 0.18), i * 3);
      }
    }
    sGeo.setDrawRange(0, i);
    for (const a of ['position', 'aTo', 'aJit', 'aColor']) sGeo.attributes[a].needsUpdate = true;
  }

  const st = { enabled: true, reduced: false, cam: false, burst: 0, box: null };
  function setBox(w, h, d) { mU.uBox.value.set(w, h, d); }
  function burst() { if (st.enabled && !st.reduced) st.burst = 1; }
  function setEnabled(v) { st.enabled = !!v; }
  function setReducedMotion(v) { st.reduced = !!v; }
  function setCamera(on) { st.cam = !!on; }

  /** 每幀：explode 0..1（已平滑）、mode 'demo'|'assembly'|...、xr 是否在 AR 中 */
  function tick(dt, { explode = 0, mode = 'demo', hidden = false } = {}) {
    const on = st.enabled && !hidden;
    if (!st.reduced) time.value += dt;
    galaxy.visible = on && !st.cam;                      // 開相機時不畫星系，避免蓋住手與背景
    motes.visible = on;
    mGeo.setDrawRange(0, st.cam ? Math.round(M * 0.3) : M); // 開相機時只留少量光點
    mU.uOpacity.value = st.cam ? 0.75 : 1; mU.uCam.value = st.cam ? 1 : 0; sU.uCam.value = st.cam ? 1 : 0;
    st.burst = Math.max(0, st.burst - dt / 2.2);
    stream.visible = on && mode === 'demo' && st.burst > 0.01;
    sU.uBurst.value = st.burst;
    sU.uExplode.value = explode;
    sU.uOpacity.value = st.cam ? 0.8 : 1;
  }

  return { tick, burst, setTracks, setBox, setEnabled, setReducedMotion, setCamera,
    setPixelRatio: (p) => { px.value = p; }, count: G + M + S, counts: N, state: st };
}
