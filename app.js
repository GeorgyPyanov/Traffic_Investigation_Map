import * as THREE from "three";
import { OrbitControls } from "/vendor/OrbitControls.js";

const canvas = document.getElementById("map");
const chartCanvas = document.getElementById("chart");
const chartCtx = chartCanvas.getContext("2d");
const statsEl = document.getElementById("stats");
const inspectorEl = document.getElementById("inspector");
const receiverIcon = document.getElementById("receiverIcon");
const playButton = document.getElementById("playButton");
const allButton = document.getElementById("allButton");
const focusButton = document.getElementById("focusButton");
const chartModeButton = document.getElementById("chartModeButton");
const timeRange = document.getElementById("timeRange");
const windowRange = document.getElementById("windowRange");
const speedRange = document.getElementById("speedRange");
const speedLabel = document.getElementById("speedLabel");
const timeLabel = document.getElementById("timeLabel");

const MAP_W = 520;
const MAP_H = 290;
const MAX_THREADS = 180;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030706);

const camera = new THREE.OrthographicCamera(-260, 260, 145, -145, 0.1, 1000);
camera.position.set(0, 0, 100);
camera.zoom = 1.25;
camera.updateProjectionMatrix();

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableRotate = false;
controls.enableDamping = true;
controls.screenSpacePanning = true;
controls.zoomSpeed = 1.08;
controls.panSpeed = 1.25;
controls.minZoom = 0.8;
controls.maxZoom = 36;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.PAN,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN,
};
controls.touches = {
  ONE: THREE.TOUCH.PAN,
  TWO: THREE.TOUCH.DOLLY_PAN,
};

const raycaster = new THREE.Raycaster();
raycaster.params.Line.threshold = 5;
const pointerNdc = new THREE.Vector2();
const pointerWorld = new THREE.Vector3();

const groups = {
  map: new THREE.Group(),
  labels: new THREE.Group(),
  threads: new THREE.Group(),
  points: new THREE.Group(),
  overlays: new THREE.Group(),
};
scene.add(groups.map, groups.labels, groups.threads, groups.points, groups.overlays);

const materials = {
  normal: new THREE.MeshBasicMaterial({ color: 0xf7fff9, transparent: true, opacity: 0.9 }),
  suspicious: new THREE.MeshBasicMaterial({ color: 0xff3048, transparent: true, opacity: 0.96 }),
  threadNormal: new THREE.LineBasicMaterial({ color: 0xf7fff9, transparent: true, opacity: 0.12 }),
  threadRed: new THREE.LineBasicMaterial({ color: 0xb71f2d, transparent: true, opacity: 0.34 }),
  threadHot: new THREE.LineBasicMaterial({ color: 0xff3048, transparent: true, opacity: 1 }),
  pulse: new THREE.LineBasicMaterial({ color: 0xff3048, transparent: true, opacity: 0 }),
  selectRing: new THREE.MeshBasicMaterial({ color: 0xff3048, transparent: true, opacity: 0.8, depthTest: false }),
};

const pulseLine = new THREE.Line(new THREE.BufferGeometry(), materials.pulse);
pulseLine.frustumCulled = false;
pulseLine.position.z = 30;
groups.overlays.add(pulseLine);

const selectedPointRing = new THREE.Mesh(
  new THREE.RingGeometry(1.5, 2.15, 40),
  materials.selectRing
);
selectedPointRing.visible = false;
selectedPointRing.position.z = 36;
groups.overlays.add(selectedPointRing);

const selectedThreadEndpointRings = [0, 1].map(() => {
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.85, 36), materials.selectRing.clone());
  ring.visible = false;
  ring.position.z = 37;
  groups.overlays.add(ring);
  return ring;
});

const state = {
  packets: [],
  packetMeshes: [],
  threads: [],
  lastOffset: -1,
  minTime: null,
  maxTime: null,
  currentTime: null,
  playing: true,
  allTime: false,
  focusSuspicious: false,
  chartMode: "normal",
  hoverPacket: null,
  hoverThread: null,
  selectedPacket: null,
  selectedThread: null,
  draggingThread: null,
  selectedAt: 0,
  lastFrame: performance.now(),
};

const countryLabels = [
  ["CANADA", -106, 57], ["UNITED STATES", -98, 38], ["MEXICO", -102, 23],
  ["BRAZIL", -52, -12], ["ARGENTINA", -64, -36], ["UNITED KINGDOM", -2, 54],
  ["EUROPE", 16, 49], ["RUSSIA", 82, 61], ["TURKEY", 35, 39],
  ["CHINA", 104, 35], ["INDIA", 78, 22], ["JAPAN", 139, 37],
  ["AUSTRALIA", 134, -25], ["SOUTH AFRICA", 24, -29], ["NORTH AFRICA", 18, 25],
];

const cityLabels = [
  ["Moscow", 37.6171, 55.7483],
  ["St Petersburg", 30.2618, 59.8983],
  ["Zhengzhou", 113.722, 34.7732],
  ["Guangzhou", 113.2539, 23.1181],
  ["Beijing", 116.395, 39.911],
  ["Shanghai", 121.4581, 31.2222],
  ["San Antonio", -98.4927, 29.4227],
  ["Bakersfield", -119.0105, 35.3696],
  ["Tokyo region", 140.3849, 37.317],
];

function geoToWorld(lon, lat, z = 0) {
  const x = (lon / 180) * 238;
  const y = (lat / 90) * 116;
  const latitudeLift = Math.sin((lon / 180) * Math.PI) * 10 * Math.cos((lat / 90) * Math.PI * 0.5);
  return new THREE.Vector3(x, y + latitudeLift, z);
}

function geoToTexture(lon, lat, width, height) {
  return {
    x: ((lon + 180) / 360) * width,
    y: ((90 - lat) / 180) * height,
  };
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height);
  const aspect = width / height;
  if (aspect >= 2) {
    camera.top = 158;
    camera.bottom = -158;
    camera.right = camera.top * aspect;
    camera.left = -camera.right;
  } else {
    camera.right = 268;
    camera.left = -268;
    camera.top = camera.right / aspect;
    camera.bottom = -camera.top;
  }
  camera.updateProjectionMatrix();
  controls.update();

  const rect = chartCanvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  chartCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
  chartCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
  chartCanvas.style.width = `${rect.width}px`;
  chartCanvas.style.height = `${rect.height}px`;
  chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function boardToTexture(x, y, width, height) {
  return {
    x: ((x + MAP_W / 2) / MAP_W) * width,
    y: ((MAP_H / 2 - y) / MAP_H) * height,
  };
}

function drawBoardBlob(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    const p = boardToTexture(x, y, ctx.canvas.width, ctx.canvas.height);
    if (index === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 4;
  ctx.fill();
  ctx.stroke();
}

function formatDateTime(seconds) {
  return new Date(seconds * 1000).toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function buildMapTexture() {
  const w = 2600;
  const h = 1450;
  const map = document.createElement("canvas");
  map.width = w;
  map.height = h;
  const ctx = map.getContext("2d");

  ctx.fillStyle = "#040706";
  ctx.fillRect(0, 0, w, h);

  const vignette = ctx.createRadialGradient(w * 0.5, h * 0.48, 160, w * 0.5, h * 0.5, w * 0.7);
  vignette.addColorStop(0, "rgba(255, 255, 246, 0.055)");
  vignette.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(210, 230, 218, 0.075)";
  ctx.lineWidth = 1;
  for (let x = -240; x <= 240; x += 30) {
    const a = boardToTexture(x, 128, w, h);
    const b = boardToTexture(x, -128, w, h);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  for (let y = -120; y <= 120; y += 20) {
    const a = boardToTexture(-250, y, w, h);
    const b = boardToTexture(250, y, w, h);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  const fill = "rgba(21, 27, 25, 0.92)";
  const stroke = "rgba(216, 232, 222, 0.34)";
  drawBoardBlob(ctx, [[-230,82],[-196,112],[-150,104],[-122,70],[-135,31],[-181,17],[-222,39]], fill, stroke);
  drawBoardBlob(ctx, [[-172,17],[-128,24],[-105,-16],[-118,-73],[-150,-104],[-184,-68],[-196,-17]], fill, stroke);
  drawBoardBlob(ctx, [[-42,79],[12,98],[74,78],[106,42],[82,7],[31,14],[-20,26],[-64,47]], fill, stroke);
  drawBoardBlob(ctx, [[12,36],[58,31],[77,0],[55,-42],[20,-65],[-14,-42],[-8,0]], fill, stroke);
  drawBoardBlob(ctx, [[76,76],[140,98],[210,76],[232,31],[200,-10],[132,-1],[92,30]], fill, stroke);
  drawBoardBlob(ctx, [[112,20],[154,18],[179,-19],[155,-54],[111,-41],[93,-6]], fill, stroke);
  drawBoardBlob(ctx, [[169,-67],[211,-55],[238,-83],[219,-112],[174,-109],[151,-86]], fill, stroke);

  ctx.strokeStyle = "rgba(216, 232, 222, 0.24)";
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, w - 6, h - 6);

  ctx.fillStyle = "rgba(233,255,245,0.18)";
  ctx.font = "32px Segoe UI, Arial, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("Traffic investigation board / custom scale", 52, 70);

  const texture = new THREE.CanvasTexture(map);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function makeLabel(text, lon, lat, size = 24, color = "rgba(233,255,245,0.85)") {
  const c = document.createElement("canvas");
  c.width = 900;
  c.height = 190;
  const ctx = c.getContext("2d");
  ctx.font = `700 ${size}px Segoe UI, Arial, sans-serif`;
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(0,0,0,0.96)";
  ctx.lineWidth = 10;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeText(text, 450, 95);
  ctx.fillText(text, 450, 95);
  const texture = new THREE.CanvasTexture(c);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, opacity: 0.92, depthTest: false }));
  sprite.position.copy(geoToWorld(lon, lat, 44));
  sprite.scale.set(size * 1.22, size * 0.26, 1);
  groups.labels.add(sprite);
}

function packetPosition(packet, spread = true) {
  const p = geoToWorld(packet.longitude, packet.latitude, 14);
  if (!spread || camera.zoom < 7) return p;
  let hash = 0;
  for (let i = 0; i < packet.ip_address.length; i += 1) hash = (hash * 31 + packet.ip_address.charCodeAt(i)) | 0;
  const angle = ((Math.abs(hash) % 360) * Math.PI) / 180;
  const radius = Math.min(4.5, (camera.zoom - 6) * 0.28);
  p.x += Math.cos(angle) * radius;
  p.y += Math.sin(angle) * radius;
  return p;
}

function createPacketMesh(packet) {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(packet.suspicious ? 1.15 : 0.72, 18),
    packet.suspicious ? materials.suspicious.clone() : materials.normal.clone()
  );
  mesh.position.copy(packetPosition(packet));
  mesh.userData.packet = packet;
  mesh.userData.baseScale = packet.suspicious ? 1 : 0.84;
  groups.points.add(mesh);
  state.packetMeshes.push(mesh);
}

function createThread(a, b, suspicious, reason) {
  const key = `${a.timestamp}-${a.ip_address}-${b.timestamp}-${b.ip_address}-${reason}`;
  if (state.threads.some((t) => t.key === key)) return;
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    suspicious ? materials.threadRed.clone() : materials.threadNormal.clone()
  );
  line.frustumCulled = false;
  const thread = {
    key,
    a,
    b,
    suspicious,
    reason,
    line,
    offset: (Math.random() - 0.5) * 14,
    velocity: 0,
    progress: 0,
    pulse: 0,
  };
  line.userData.thread = thread;
  groups.threads.add(line);
  state.threads.push(thread);
  if (state.threads.length > MAX_THREADS) {
    const old = state.threads.shift();
    groups.threads.remove(old.line);
    old.line.geometry.dispose();
    old.line.material.dispose();
  }
}

function createThreadsForPacket(packet) {
  const index = state.packets.indexOf(packet);
  if (index < 0) return;
  const candidates = [];
  for (let i = Math.max(0, index - 4); i <= Math.min(state.packets.length - 1, index + 4); i += 1) {
    if (i !== index) candidates.push(state.packets[i]);
  }
  const prefix = packet.ip_address.split(".")[0];
  for (let i = state.packets.length - 1; i >= 0 && candidates.length < 12; i -= 1) {
    const item = state.packets[i];
    if (item !== packet && item.ip_address.split(".")[0] === prefix) candidates.push(item);
  }
  candidates.slice(0, 12).forEach((item) => {
    const a = item.timestamp <= packet.timestamp ? item : packet;
    const b = item.timestamp <= packet.timestamp ? packet : item;
    createThread(a, b, packet.suspicious || item.suspicious, item.ip_address.split(".")[0] === prefix ? "same-ip-prefix" : "selected-neighbor");
  });
}

function activeWindowContains(packet) {
  if (state.allTime || state.currentTime === null) return true;
  const windowSeconds = Number(windowRange.value);
  return packet.timestamp <= state.currentTime && packet.timestamp >= state.currentTime - windowSeconds;
}

function threadVisible(thread) {
  if (state.focusSuspicious && !thread.suspicious) return false;
  if (state.focusSuspicious && (!activeWindowContains(thread.a) || !activeWindowContains(thread.b))) return false;
  if (!activeWindowContains(thread.a) && !activeWindowContains(thread.b)) return false;
  if (thread === state.selectedThread || thread === state.hoverThread) return true;
  if (state.selectedPacket && (thread.a === state.selectedPacket || thread.b === state.selectedPacket)) return true;
  if (state.hoverPacket && (thread.a === state.hoverPacket || thread.b === state.hoverPacket)) return true;
  if (thread.suspicious) return true;
  return !state.selectedPacket && state.threads.indexOf(thread) % 70 === 0;
}

function focusEndpointSet() {
  const endpoints = new Set();
  if (!state.focusSuspicious) return endpoints;
  for (const thread of state.threads) {
    if (!thread.suspicious) continue;
    if (!activeWindowContains(thread.a) || !activeWindowContains(thread.b)) continue;
    endpoints.add(thread.a);
    endpoints.add(thread.b);
  }
  return endpoints;
}

function curvePoints(thread, dt) {
  const start = packetPosition(thread.a);
  const end = packetPosition(thread.b);
  const mid = start.clone().lerp(end, 0.5);
  const delta = end.clone().sub(start);
  const normal = new THREE.Vector3(-delta.y, delta.x, 0).normalize();
  const linkedToSelected = state.selectedPacket && (thread.a === state.selectedPacket || thread.b === state.selectedPacket);
  const selected = thread === state.selectedThread;
  if (selected || linkedToSelected) {
    const target = thread === state.draggingThread ? pointerWorld.clone().sub(mid).dot(normal) : 0;
    const stiffness = selected ? 0.14 : 0.08;
    thread.velocity += (target - thread.offset) * stiffness * dt;
    thread.velocity *= Math.pow(selected ? 0.72 : 0.82, dt);
    thread.offset += thread.velocity;
  } else {
    const target = Math.sin((thread.a.timestamp + thread.b.timestamp) * 0.017) * 10;
    thread.velocity += (target - thread.offset) * (thread.suspicious ? 0.08 : 0.05) * dt;
    thread.velocity *= Math.pow(0.84, dt);
    thread.offset += thread.velocity;
  }
  const control = mid.add(normal.multiplyScalar(thread.offset));

  const shouldReveal = state.allTime || (state.currentTime !== null && state.currentTime >= thread.b.timestamp);
  if (!shouldReveal) thread.progress = 0;
  else thread.progress = Math.min(1, thread.progress + (0.022 + Number(speedRange.value) * 0.0011) * dt);

  const progress = state.allTime ? 1 : thread.progress;
  const points = [];
  const count = 36;
  for (let i = 0; i <= Math.max(1, Math.floor(count * progress)); i += 1) {
    const t = i / count;
    const p = start.clone().multiplyScalar((1 - t) * (1 - t))
      .add(control.clone().multiplyScalar(2 * (1 - t) * t))
      .add(end.clone().multiplyScalar(t * t));
    p.z = thread === state.selectedThread || thread === state.hoverThread ? 28 : 18;
    points.push(p);
  }
  return { points, start, end, control };
}

function updateThreads(dt) {
  for (const thread of state.threads) {
    thread.line.visible = threadVisible(thread);
    if (!thread.line.visible) continue;
    const { points } = curvePoints(thread, dt);
    thread.line.geometry.setFromPoints(points);
    const linkedToSelected = state.selectedPacket && (thread.a === state.selectedPacket || thread.b === state.selectedPacket);
    const hot = thread === state.selectedThread || thread === state.hoverThread || linkedToSelected;
    const color = thread.suspicious ? (hot ? 0xff3048 : 0xb71f2d) : 0xf7fff9;
    thread.line.material.opacity = hot ? 0.98 : thread.suspicious ? 0.28 : 0.07;
    thread.line.material.color.set(color);
  }
}

function updatePulse() {
  if (!state.selectedThread || state.selectedThread.pulse <= 0 || state.selectedThread.pulse > 1) {
    pulseLine.visible = false;
    return;
  }
  pulseLine.visible = true;
  const thread = state.selectedThread;
  const attr = thread.line.geometry.attributes.position;
  if (!attr || attr.count < 2) {
    pulseLine.visible = false;
    return;
  }
  const points = [];
  for (let i = 0; i < attr.count; i += 1) {
    points.push(new THREE.Vector3(attr.getX(i), attr.getY(i), attr.getZ(i) + 2));
  }
  const idx = Math.max(1, Math.floor(points.length * thread.pulse));
  const seg = points.slice(Math.max(0, idx - 4), Math.min(points.length, idx + 2));
  pulseLine.geometry.setFromPoints(seg);
  pulseLine.material.opacity = 1;
  pulseLine.material.color.set(thread.suspicious ? 0xff3048 : 0xf7fff9);
  thread.pulse = Math.min(1.1, thread.pulse + 0.018 * Math.max(1, Number(speedRange.value) / 8));
}

function updateScene(dt) {
  const focusEndpoints = focusEndpointSet();
  const selectedThreadEndpoints = state.selectedThread ? new Set([state.selectedThread.a, state.selectedThread.b]) : new Set();
  for (const mesh of state.packetMeshes) {
    const packet = mesh.userData.packet;
    mesh.position.copy(packetPosition(packet));
    const active = activeWindowContains(packet);
    const focusVisible = !state.focusSuspicious || packet.suspicious || focusEndpoints.has(packet);
    mesh.visible = (active && focusVisible) || state.allTime || packet === state.selectedPacket;
    const age = state.currentTime === null ? 0 : Math.max(0, state.currentTime - packet.timestamp);
    const selected = packet === state.selectedPacket || packet === state.hoverPacket;
    const endpoint = selectedThreadEndpoints.has(packet);
    mesh.material.opacity = selected ? 1 : state.allTime ? 0.82 : Math.max(0.16, 1 - age / Math.max(1, Number(windowRange.value)));
    mesh.scale.setScalar((endpoint ? 1.75 : selected ? 2.15 : mesh.userData.baseScale) / Math.max(1, Math.sqrt(camera.zoom) * 0.68));
  }
  if (state.selectedPacket) {
    const p = packetPosition(state.selectedPacket);
    const pulse = 1 + Math.sin((performance.now() - state.selectedAt) * 0.008) * 0.12;
    selectedPointRing.visible = true;
    selectedPointRing.position.set(p.x, p.y, 36);
    selectedPointRing.scale.setScalar((2.4 * pulse) / Math.max(1, Math.sqrt(camera.zoom) * 0.66));
    selectedPointRing.material.color.set(state.selectedPacket.suspicious ? 0xff3048 : 0xf7fff9);
    selectedPointRing.material.opacity = state.selectedPacket.suspicious ? 0.82 : 0.72;
  } else {
    selectedPointRing.visible = false;
  }
  if (state.selectedThread) {
    const endpoints = [state.selectedThread.a, state.selectedThread.b];
    endpoints.forEach((packet, index) => {
      const p = packetPosition(packet);
      const pulse = 1 + Math.sin((performance.now() - state.selectedAt) * 0.007 + index) * 0.08;
      const ring = selectedThreadEndpointRings[index];
      ring.visible = true;
      ring.position.set(p.x, p.y, 37);
      ring.scale.setScalar((1.85 * pulse) / Math.max(1, Math.sqrt(camera.zoom) * 0.66));
      ring.material.color.set(packet.suspicious ? 0xff3048 : 0xf7fff9);
      ring.material.opacity = packet.suspicious ? 0.62 : 0.58;
    });
  } else {
    selectedThreadEndpointRings.forEach((ring) => {
      ring.visible = false;
    });
  }
  updateThreads(dt);
  updatePulse();
}

function nearestPlace(packet) {
  let best = null;
  let bestD = Infinity;
  for (const [name, lon, lat] of cityLabels.concat(countryLabels)) {
    const d = Math.hypot((packet.longitude - lon) * Math.cos((lat * Math.PI) / 180), packet.latitude - lat);
    if (d < bestD) {
      best = name;
      bestD = d;
    }
  }
  return best || `${packet.latitude.toFixed(1)}, ${packet.longitude.toFixed(1)}`;
}

function drawChart() {
  const rect = chartCanvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  chartCtx.clearRect(0, 0, w, h);
  chartCtx.strokeStyle = "rgba(120, 255, 200, 0.10)";
  for (let y = 28; y < h - 18; y += 30) {
    chartCtx.beginPath();
    chartCtx.moveTo(0, y);
    chartCtx.lineTo(w, y);
    chartCtx.stroke();
  }
  const buckets = new Map();
  const range = state.minTime !== null && state.maxTime !== null ? Math.max(1, state.maxTime - state.minTime) : 1;
  const bucketCount = 24;
  const bucketSize = Math.max(1, range / bucketCount);
  for (let i = 0; i < bucketCount; i += 1) {
    buckets.set(i, { normal: 0, suspicious: 0, timestamp: (state.minTime || 0) + i * bucketSize });
  }
  for (const packet of state.packets) {
    const index = state.minTime === null
      ? 0
      : Math.max(0, Math.min(bucketCount - 1, Math.floor((packet.timestamp - state.minTime) / bucketSize)));
    buckets.get(index)[packet.suspicious ? "suspicious" : "normal"] += 1;
  }
  const entries = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  const key = state.chartMode === "suspicious" ? "suspicious" : "normal";
  const color = key === "suspicious" ? "rgba(183, 31, 45, 0.94)" : "rgba(247, 255, 249, 0.84)";
  const softColor = key === "suspicious" ? "rgba(183, 31, 45, 0.18)" : "rgba(247, 255, 249, 0.16)";
  const values = entries.map(([, value]) => value[key]);
  const total = values.reduce((sum, value) => sum + value, 0);
  const peak = Math.max(1, ...values);
  const usableH = h - 50;
  const step = w / Math.max(1, entries.length);

  chartCtx.fillStyle = "rgba(233, 255, 245, 0.78)";
  chartCtx.font = "12px Segoe UI, Arial, sans-serif";
  chartCtx.textAlign = "left";
  chartCtx.fillText(`${key === "suspicious" ? "Suspicious" : "Normal"} packets`, 0, 13);
  chartCtx.textAlign = "right";
  chartCtx.fillText(`total ${total} / peak ${peak}`, w, 13);

  const baseY = h - 20;
  const barW = Math.max(5, step - 3);
  entries.forEach(([, value], index) => {
    const count = value[key];
    const x = index * step + 1.5;
    const barH = count > 0 ? Math.max(5, (count / peak) * usableH) : 0;
    chartCtx.fillStyle = softColor;
    chartCtx.fillRect(x, 24, barW, usableH);
    chartCtx.fillStyle = color;
    chartCtx.fillRect(x, baseY - barH, barW, barH);
  });

  chartCtx.strokeStyle = color;
  chartCtx.lineWidth = 2;
  chartCtx.beginPath();
  entries.forEach(([, value], index) => {
    const count = value[key];
    const x = index * step + step * 0.5;
    const y = baseY - (count / peak) * usableH;
    if (index === 0) chartCtx.moveTo(x, y);
    else chartCtx.lineTo(x, y);
  });
  chartCtx.stroke();

  if (state.currentTime !== null && state.maxTime > state.minTime) {
    const x = ((state.currentTime - state.minTime) / (state.maxTime - state.minTime)) * w;
    chartCtx.strokeStyle = "#ff3048";
    chartCtx.lineWidth = 2;
    chartCtx.beginPath();
    chartCtx.moveTo(x, 0);
    chartCtx.lineTo(x, h);
    chartCtx.stroke();

    chartCtx.fillStyle = "rgba(255, 48, 72, 0.95)";
    chartCtx.font = "11px Segoe UI, Arial, sans-serif";
    chartCtx.textAlign = x > w - 112 ? "right" : "left";
    chartCtx.fillText(formatDateTime(state.currentTime), Math.min(w - 4, x + 5), 27);
  }

  if (state.minTime !== null && state.maxTime !== null) {
    const mid = (state.minTime + state.maxTime) / 2;
    chartCtx.fillStyle = "rgba(233, 255, 245, 0.68)";
    chartCtx.font = "11px Segoe UI, Arial, sans-serif";
    chartCtx.textBaseline = "bottom";
    chartCtx.textAlign = "left";
    chartCtx.fillText(formatDateTime(state.minTime), 0, h - 2);
    chartCtx.textAlign = "center";
    chartCtx.fillText(formatDateTime(mid), w / 2, h - 2);
    chartCtx.textAlign = "right";
    chartCtx.fillText(formatDateTime(state.maxTime), w, h - 2);
    chartCtx.textBaseline = "alphabetic";
  }
}

function updateStats() {
  const suspicious = state.packets.filter((p) => p.suspicious).length;
  statsEl.innerHTML = `
    <div><strong>${state.packets.length}</strong><span>packages</span></div>
    <div><strong>${suspicious}</strong><span>suspicious</span></div>
    <div><strong>${state.packets.length - suspicious}</strong><span>normal</span></div>
  `;
}

function updateTimeline() {
  if (state.minTime === null || state.maxTime === null) return;
  timeRange.min = String(state.minTime);
  timeRange.max = String(state.maxTime);
  if (state.currentTime === null) state.currentTime = state.minTime;
  state.currentTime = Math.min(state.currentTime, state.maxTime);
  timeRange.value = String(state.currentTime);
  timeLabel.textContent = state.allTime
    ? `All time: ${formatDateTime(state.minTime)} - ${formatDateTime(state.maxTime)}`
    : `Current: ${formatDateTime(state.currentTime)} | Start: ${formatDateTime(state.minTime)} | End: ${formatDateTime(state.maxTime)} | Window: ${windowRange.value}s`;
  speedLabel.textContent = `${speedRange.value}x`;
}

function updateInspector() {
  if (state.selectedPacket && !state.hoverPacket && !state.selectedThread) {
    const linked = state.threads.filter((thread) => thread.a === state.selectedPacket || thread.b === state.selectedPacket).length;
    inspectorEl.innerHTML = `
      <strong>${state.selectedPacket.suspicious ? "Selected suspicious packet" : "Selected normal packet"}</strong><br>
      IP: ${state.selectedPacket.ip_address}<br>
      Area: ${nearestPlace(state.selectedPacket)}<br>
      Coordinates: ${state.selectedPacket.latitude.toFixed(4)}, ${state.selectedPacket.longitude.toFixed(4)}<br>
      Visible links: ${linked}<br>
      Time: ${new Date(state.selectedPacket.timestamp * 1000).toLocaleString()}
    `;
    return;
  }
  if (state.selectedThread && !state.hoverPacket) {
    inspectorEl.innerHTML = `
      <strong>${state.selectedThread.suspicious ? "Selected suspicious thread" : "Selected timeline thread"}</strong><br>
      From: ${state.selectedThread.a.ip_address} / ${nearestPlace(state.selectedThread.a)}<br>
      To: ${state.selectedThread.b.ip_address} / ${nearestPlace(state.selectedThread.b)}<br>
      Reason: ${state.selectedThread.reason === "same-prefix-suspicious" || state.selectedThread.reason === "same-ip-prefix" ? "same IP prefix" : "timeline neighbor"}
    `;
    return;
  }
  if (!state.hoverPacket) {
    inspectorEl.textContent = "Drag the board to pan. Scroll to zoom. Click a packet to reveal its links; click and drag a thread to bend it.";
    return;
  }
  const packet = state.hoverPacket;
  inspectorEl.innerHTML = `
    <strong>${packet.suspicious ? "Suspicious packet" : "Normal packet"}</strong><br>
    IP: ${packet.ip_address}<br>
    Area: ${nearestPlace(packet)}<br>
    Location: ${packet.latitude.toFixed(4)}, ${packet.longitude.toFixed(4)}<br>
    Time: ${new Date(packet.timestamp * 1000).toLocaleString()}
  `;
}

function setPointer(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  pointerWorld.set(pointerNdc.x, pointerNdc.y, 0.5).unproject(camera);
  pointerWorld.z = 0;
}

function worldToScreen(point) {
  const rect = renderer.domElement.getBoundingClientRect();
  const projected = point.clone().project(camera);
  return {
    x: (projected.x * 0.5 + 0.5) * rect.width,
    y: (-projected.y * 0.5 + 0.5) * rect.height,
  };
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const x = ax + dx * t;
  const y = ay + dy * t;
  return Math.hypot(px - x, py - y);
}

function pickPacketScreen(x, y) {
  let best = null;
  let bestD = camera.zoom > 10 ? 34 : 26;
  for (const mesh of state.packetMeshes) {
    if (!mesh.visible) continue;
    const p = worldToScreen(mesh.position);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      best = mesh.userData.packet;
      bestD = d;
    }
  }
  return best;
}

function pickThreadScreen(x, y) {
  let best = null;
  let bestD = camera.zoom > 10 ? 42 : 30;
  for (const thread of state.threads) {
    if (!thread.line.visible) continue;
    const attr = thread.line.geometry.attributes.position;
    if (!attr || attr.count < 2) continue;
    for (let i = 1; i < attr.count; i += 1) {
      const a = worldToScreen(new THREE.Vector3(attr.getX(i - 1), attr.getY(i - 1), attr.getZ(i - 1)));
      const b = worldToScreen(new THREE.Vector3(attr.getX(i), attr.getY(i), attr.getZ(i)));
      const d = distanceToSegment(x, y, a.x, a.y, b.x, b.y);
      if (d < bestD) {
        best = thread;
        bestD = d;
      }
    }
  }
  return best;
}

function pick(event) {
  camera.updateMatrixWorld();
  setPointer(event);
  const rect = renderer.domElement.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  state.hoverPacket = pickPacketScreen(x, y);
  state.hoverThread = pickThreadScreen(x, y);
}

async function pollPackages() {
  const response = await fetch(`/api/packages?after=${state.lastOffset}&limit=5000`);
  const data = await response.json();
  if (data.packages.length) {
    receiverIcon.classList.remove("receiving");
    void receiverIcon.offsetWidth;
    receiverIcon.classList.add("receiving");
  }
  for (const packet of data.packages) {
    const previous = state.packets[state.packets.length - 1];
    state.packets.push(packet);
    state.minTime = state.minTime === null ? packet.timestamp : Math.min(state.minTime, packet.timestamp);
    state.maxTime = state.maxTime === null ? packet.timestamp : Math.max(state.maxTime, packet.timestamp);
    createPacketMesh(packet);
    if (previous && (packet.suspicious || previous.suspicious || state.packets.length % 70 === 0)) {
      createThread(previous, packet, packet.suspicious || previous.suspicious, "time-neighbor");
    }
    if (packet.suspicious) {
      const prefix = packet.ip_address.split(".")[0];
      const related = [...state.packets].slice(-180, -1).reverse().find((item) => item.ip_address.split(".")[0] === prefix);
      if (related) createThread(related, packet, true, "same-prefix-suspicious");
    }
  }
  state.lastOffset = data.total - 1;
  updateStats();
  updateTimeline();
}

function advanceTimeline(dtMs) {
  if (!state.playing || state.allTime || state.minTime === null || state.maxTime === null) return;
  if (state.currentTime === null) state.currentTime = state.minTime;
  state.currentTime += (dtMs / 1000) * Number(speedRange.value);
  if (state.currentTime >= state.maxTime) {
    state.currentTime = state.maxTime;
    state.playing = false;
    playButton.textContent = "Play";
  }
  updateTimeline();
}

function animate(now) {
  requestAnimationFrame(animate);
  const dtMs = Math.min(48, now - state.lastFrame);
  state.lastFrame = now;
  advanceTimeline(dtMs);
  controls.update();
  updateScene(dtMs / 16.67);
  drawChart();
  updateInspector();
  renderer.render(scene, camera);
}

async function init() {
  resize();
  const mapTexture = buildMapTexture();
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(MAP_W, MAP_H),
    new THREE.MeshBasicMaterial({ map: mapTexture })
  );
  groups.map.add(plane);
  for (const [name, lon, lat] of countryLabels) makeLabel(name, lon, lat, 34, "rgba(218,232,224,0.82)");
  for (const [name, lon, lat] of cityLabels) makeLabel(name, lon, lat, 38, "rgba(255,250,242,0.96)");
  pollPackages().catch(console.error);
  setInterval(() => pollPackages().catch(console.error), 700);
  requestAnimationFrame((now) => {
    state.lastFrame = now;
    animate(now);
  });
}

window.addEventListener("resize", resize);
canvas.addEventListener("pointermove", (event) => {
  pick(event);
  if (state.draggingThread) setPointer(event);
});
canvas.addEventListener("pointerdown", (event) => {
  pick(event);
  if (state.hoverPacket) {
    state.selectedPacket = state.hoverPacket;
    state.selectedThread = null;
    state.selectedAt = performance.now();
    createThreadsForPacket(state.selectedPacket);
    for (const thread of state.threads) {
      if (thread.a === state.selectedPacket || thread.b === state.selectedPacket) {
        thread.progress = Math.max(thread.progress, 0.001);
        thread.velocity += thread.suspicious ? 3.2 : 2.2;
      }
    }
    return;
  }
  if (state.hoverThread) {
    state.selectedPacket = null;
    state.selectedThread = state.hoverThread;
    state.draggingThread = null;
    state.selectedAt = performance.now();
    state.selectedThread.pulse = 0.001;
    state.selectedThread.progress = 1;
    state.selectedThread.velocity += state.selectedThread.suspicious ? 2.6 : 1.8;
  }
});
canvas.addEventListener("pointerup", () => {
  state.draggingThread = null;
  controls.enabled = true;
});

playButton.addEventListener("click", () => {
  state.playing = !state.playing;
  playButton.textContent = state.playing ? "Pause" : "Play";
});
allButton.addEventListener("click", () => {
  state.allTime = !state.allTime;
  allButton.textContent = state.allTime ? "Current window" : "All time";
  updateTimeline();
});
focusButton.addEventListener("click", () => {
  state.focusSuspicious = !state.focusSuspicious;
  focusButton.textContent = state.focusSuspicious ? "Show all" : "Suspicious only";
});
chartModeButton.addEventListener("click", () => {
  state.chartMode = state.chartMode === "normal" ? "suspicious" : "normal";
  chartModeButton.textContent = state.chartMode === "normal" ? "Normal" : "Suspicious";
});
timeRange.addEventListener("input", () => {
  state.playing = false;
  playButton.textContent = "Play";
  state.allTime = false;
  allButton.textContent = "All time";
  state.currentTime = Number(timeRange.value);
  updateTimeline();
});
windowRange.addEventListener("input", updateTimeline);
speedRange.addEventListener("input", updateTimeline);

init().catch(console.error);
