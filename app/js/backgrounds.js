// Fundos com estampa para o cartão de citação, gerados por código (sem imagens de terceiros).
// Cada fundo desenha em um contexto 2D de tamanho W×H.

// ----- Ruído (Perlin 2D com semente) -----

function makeNoise(seed) {
  const perm = Array.from({ length: 256 }, (_, i) => i);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const grad = (h, x, y) => {
    switch (h & 7) {
      case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
      case 4: return x; case 5: return -x; case 6: return y; default: return -y;
    }
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  return (x, y) => {
    let X = Math.floor(x);
    let Y = Math.floor(y);
    x -= X; y -= Y; X &= 255; Y &= 255;
    const u = fade(x);
    const v = fade(y);
    const a = p[X] + Y;
    const b = p[X + 1] + Y;
    return lerp(lerp(grad(p[a], x, y), grad(p[b], x - 1, y), u),
      lerp(grad(p[a + 1], x, y - 1), grad(p[b + 1], x - 1, y - 1), u), v);
  };
}

function makeFbm(seed, octaves = 4) {
  const n = makeNoise(seed);
  return (x, y) => {
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * n(x * f, y * f);
      f *= 2.02;
      amp *= 0.5;
    }
    return sum;
  };
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rampColor(stops, t) {
  t = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  const f = t - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function smooth(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// ----- Granulado de filme -----

let grainTile = null;
function grain(g, W, H, alpha) {
  if (!grainTile) {
    grainTile = new OffscreenCanvas(220, 220);
    const c = grainTile.getContext('2d');
    const img = c.createImageData(220, 220);
    const r = rng(7);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (r() - 0.5) * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  }
  g.save();
  g.globalAlpha = alpha;
  g.globalCompositeOperation = 'overlay';
  g.fillStyle = g.createPattern(grainTile, 'repeat');
  const k = Math.max(1, W / 1080);
  g.scale(k, k);
  g.fillRect(0, 0, W / k, H / k);
  g.restore();
}

function vignette(g, W, H, strength) {
  const v = g.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.25, W / 2, H * 0.5, Math.max(W, H) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, `rgba(0,0,0,${strength})`);
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
}

// ----- Mármore fluido -----

const MARBLE_LIGHT = ['#f4f5f7', '#e1e4e8', '#c3c8cf', '#9aa0a9', '#6c727c', '#454a52'].map(hexToRgb);
const MARBLE_DARK = ['#0b0c0f', '#16191e', '#262a31', '#3d434c', '#69707b', '#b6bcc5'].map(hexToRgb);

function marble(dark) {
  return (g, W, H) => {
    const res = Math.max(48, Math.round(W / 2));
    const rh = Math.round(res * H / W);
    const c = new OffscreenCanvas(res, rh);
    const cg = c.getContext('2d');
    const img = cg.createImageData(res, rh);
    const f1 = makeFbm(11, 4);
    const f2 = makeFbm(23, 3);
    const f3 = makeFbm(37, 3);
    const ramp = dark ? MARBLE_DARK : MARBLE_LIGHT;
    const sc = 1.25 / res;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < res; x++) {
        const nx = x * sc;
        const ny = y * sc * 0.8;
        // Distorção em camadas (domain warping): aspecto de tinta escorrida
        const qx = f2(nx, ny);
        const qy = f2(nx + 5.2, ny + 1.3);
        const rx = f3(nx + 4 * qx + 1.7, ny + 4 * qy + 9.2);
        const ry = f3(nx + 4 * qx + 8.3, ny + 4 * qy + 2.8);
        const v = f1(nx + 4 * rx, ny + 4 * ry);
        // Faixas largas e suaves seguindo o fluxo
        const flow = v * 3.2 + rx * 1.4;
        const wave = 0.5 + 0.5 * Math.sin(flow * Math.PI * 2);
        const base = 0.18 + wave * 0.5 + ry * 0.4;
        // Veio fino nas bordas das faixas e faixa marcante ocasional
        const edge = Math.abs(((flow % 1) + 1) % 1 - 0.5);
        const vein = (1 - smooth(0.0, 0.09, edge)) * 0.45;
        const band = smooth(0.12, 0.22, -qx);
        const tone = dark ? base * 0.75 + vein * 0.5 + band * 0.12 : base - vein * 0.35 + band * 0.25;
        const col = rampColor(ramp, tone);
        const i = (y * res + x) * 4;
        img.data[i] = col[0];
        img.data[i + 1] = col[1];
        img.data[i + 2] = col[2];
        img.data[i + 3] = 255;
      }
    }
    cg.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, W, H);
    grain(g, W, H, dark ? 0.06 : 0.04);
  };
}

// ----- Grade ondulada -----

function grid(g, W, H) {
  const bg = g.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.5, Math.max(W, H) * 0.7);
  bg.addColorStop(0, '#1b1b1d');
  bg.addColorStop(1, '#030303');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const n = makeNoise(5);
  const cell = W / 6.2;
  const amp = cell * 0.05;
  g.strokeStyle = 'rgba(225,225,225,.62)';
  g.lineWidth = Math.max(1, W / 480);
  g.lineCap = 'round';
  const step = W / 90;
  for (let x0 = cell * 0.35; x0 < W + cell; x0 += cell) {
    g.beginPath();
    for (let y = -10; y <= H + 10; y += step) {
      const x = x0 + n(x0 * 0.01, y * 0.0025) * amp * 3 + Math.sin(y / (cell * 1.7) + x0) * amp;
      y < 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let y0 = cell * 0.5; y0 < H + cell; y0 += cell) {
    g.beginPath();
    for (let x = -10; x <= W + 10; x += step) {
      const y = y0 + n(x * 0.0025, y0 * 0.01 + 40) * amp * 3 + Math.sin(x / (cell * 1.9) + y0) * amp;
      x < 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }
  vignette(g, W, H, 0.55);
  grain(g, W, H, 0.07);
}

// ----- Montanhas -----

/** Perfil de cordilheira: picos definidos + rugosidade. peaks: [centro, largura, altura] em frações. */
function ridgeLine(W, H, base, peaks, seed, rough) {
  const n = makeFbm(seed, 4);
  const pts = [];
  const N = 360;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    let h = 0;
    for (const [c, wl, wr, ht] of peaks) {
      const d = (u < c ? c - u : u - c) / (u < c ? wl : wr);
      if (d < 1) h = Math.max(h, ht * Math.pow(1 - d, 1.6) * (1 - 0.25 * d));
    }
    const k = Math.max(0.3, h / 0.25);
    const jag = n(u * 9, seed) * rough * 1.4 + n(u * 30, seed + 3) * rough * 0.6 + n(u * 110, seed + 7) * rough * 0.18;
    pts.push([u * W, H * (base - h - jag * k)]);
  }
  return pts;
}

function fillRidge(g, pts, W, H, style) {
  path(g, pts, W, H);
  g.fillStyle = style;
  g.fill();
}

/** Escurece a face direita de cada pico (luz vindo da esquerda). */
function shadeFaces(g, pts, H, color) {
  g.fillStyle = color;
  const ys = pts.map((p) => p[1]);
  for (let i = 2; i < pts.length - 2; i++) {
    // pico local em escala ampla
    const win = 18;
    let isPeak = true;
    for (let k = Math.max(0, i - win); k <= Math.min(pts.length - 1, i + win); k++) if (ys[k] < ys[i]) { isPeak = false; break; }
    if (!isPeak) continue;
    let j = i + 1;
    while (j < pts.length - 1 && !(ys[j] > ys[j - 1] && ys[j + 1] <= ys[j] && ys[j] - ys[i] > H * 0.04)) j++;
    const valley = pts[j];
    const foot = pts[i][0] + (valley[0] - pts[i][0]) * 0.18;
    g.beginPath();
    g.moveTo(pts[i][0], pts[i][1]);
    for (let k = i + 1; k <= j; k++) g.lineTo(pts[k][0], pts[k][1]);
    g.lineTo(valley[0], H);
    g.lineTo(foot, H);
    g.closePath();
    g.fill();
  }
}

function mountains(g, W, H) {
  // Céu
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0a3266');
  sky.addColorStop(0.5, '#13579a');
  sky.addColorStop(0.8, '#2b7bc0');
  sky.addColorStop(1, '#5aa0d6');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // Nuvem fina
  g.save();
  g.filter = `blur(${Math.round(W / 70)}px)`;
  g.fillStyle = 'rgba(255,255,255,.2)';
  g.beginPath();
  g.ellipse(W * 0.6, H * 0.5, W * 0.17, H * 0.01, -0.45, 0, Math.PI * 2);
  g.ellipse(W * 0.47, H * 0.545, W * 0.08, H * 0.008, 0.8, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // Camada distante, azulada (perspectiva atmosférica)
  const far = ridgeLine(W, H, 0.78, [[0.12, 0.2, 0.3, 0.13], [0.42, 0.2, 0.16, 0.09], [0.82, 0.3, 0.25, 0.15]], 4, 0.02);
  fillRidge(g, far, W, H, '#a9c3dd');
  shadeFaces(g, far, H, 'rgba(60,95,140,.22)');

  // Montanha principal com neve
  const main = ridgeLine(W, H, 0.86, [[0.55, 0.38, 0.5, 0.3], [0.2, 0.3, 0.2, 0.17], [0.9, 0.22, 0.3, 0.2]], 19, 0.03);
  const top = Math.min(...main.map((p) => p[1]));
  const snow = g.createLinearGradient(0, top, 0, H);
  snow.addColorStop(0, '#ffffff');
  snow.addColorStop(0.45, '#eef3f8');
  snow.addColorStop(1, '#b9c8d8');
  fillRidge(g, main, W, H, snow);
  g.save();
  path(g, main, W, H);
  g.clip();
  shadeFaces(g, main, H, 'rgba(48,70,102,.34)');
  // Estrias de rocha descendo das cristas
  const f = makeFbm(41, 3);
  const r0 = rng(29);
  g.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const idx = Math.floor(r0() * main.length);
    const [x0, y0] = main[idx];
    const len = H * (0.03 + r0() * 0.09);
    const dir = (r0() < 0.5 ? -1 : 1) * (0.35 + r0() * 0.4);
    g.strokeStyle = `rgba(60,75,95,${0.12 + r0() * 0.18})`;
    g.lineWidth = W * (0.002 + r0() * 0.004);
    g.beginPath();
    g.moveTo(x0, y0 + H * 0.004);
    for (let t = 0; t <= 1.001; t += 0.1) {
      const wob = f(x0 * 0.01 + t * 2, i) * W * 0.02;
      g.lineTo(x0 + dir * len * t + wob, y0 + len * t * 1.4);
    }
    g.stroke();
  }
  g.restore();

  // Colinas próximas
  const near = ridgeLine(W, H, 0.92, [[0.08, 0.3, 0.3, 0.07], [0.7, 0.35, 0.35, 0.05]], 57, 0.012);
  fillRidge(g, near, W, H, '#1e3a4a');

  // Floresta escura na base (deixa o rodapé legível)
  const r = rng(91);
  const baseY = H * 0.915;
  g.fillStyle = '#0c171c';
  g.beginPath();
  g.moveTo(0, H);
  let x = -10;
  while (x < W + 20) {
    const w = W * (0.014 + r() * 0.016);
    const h = H * (0.025 + r() * 0.045);
    const yb = baseY - Math.sin(x / W * 4 + 1) * H * 0.012;
    g.lineTo(x, yb);
    g.lineTo(x + w / 2, yb - h);
    g.lineTo(x + w, yb);
    x += w * 0.65;
  }
  g.lineTo(W + 20, H);
  g.closePath();
  g.fill();
  const fade = g.createLinearGradient(0, H * 0.8, 0, H);
  fade.addColorStop(0, 'rgba(8,16,20,0)');
  fade.addColorStop(0.6, 'rgba(8,16,20,.55)');
  fade.addColorStop(1, 'rgba(8,16,20,.85)');
  g.fillStyle = fade;
  g.fillRect(0, H * 0.8, W, H * 0.2);
  grain(g, W, H, 0.09);
}

function path(g, pts, W, H) {
  g.beginPath();
  g.moveTo(0, H);
  for (const [x, y] of pts) g.lineTo(x, y);
  g.lineTo(W, H);
  g.closePath();
}

// ----- Aurora (manchas de cor desfocadas) -----

function aurora(hue) {
  return (g, W, H) => {
    const h = hue == null ? 0.72 : hue;
    const hs = (d, s, l, a = 1) => `hsla(${Math.round(((h + d) % 1 + 1) % 1 * 360)}, ${s}%, ${l}%, ${a})`;
    g.fillStyle = hs(0, 45, 7);
    g.fillRect(0, 0, W, H);
    const r = rng(Math.round(h * 1000) + 3);
    g.save();
    g.filter = `blur(${Math.round(W * 0.09)}px)`;
    const blobs = [[0, 70, 52], [0.08, 75, 58], [-0.1, 65, 45], [0.18, 70, 60], [-0.05, 80, 35]];
    for (const [d, s, l] of blobs) {
      const cx = W * (0.1 + r() * 0.8);
      const cy = H * (0.05 + r() * 0.75);
      const rad = W * (0.25 + r() * 0.3);
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grd.addColorStop(0, hs(d, s, l, 0.95));
      grd.addColorStop(1, hs(d, s, l, 0));
      g.fillStyle = grd;
      g.fillRect(0, 0, W, H);
    }
    g.restore();
    vignette(g, W, H, 0.45);
    grain(g, W, H, 0.09);
  };
}

// ----- Papel -----

function paper(g, W, H) {
  g.fillStyle = '#f1e8d5';
  g.fillRect(0, 0, W, H);
  const res = Math.round(W / 2);
  const rh = Math.round(res * H / W);
  const c = new OffscreenCanvas(res, rh);
  const cg = c.getContext('2d');
  const img = cg.createImageData(res, rh);
  const f = makeFbm(9, 5);
  const r = rng(13);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < res; x++) {
      const v = f(x / res * 8, y / res * 8) * 0.5 + f(x / res * 40, y / res * 3) * 0.25;
      const i = (y * res + x) * 4;
      const base = 120 + v * 140 + (r() - 0.5) * 18;
      img.data[i] = base + 20; img.data[i + 1] = base + 8; img.data[i + 2] = base - 15;
      img.data[i + 3] = 40;
    }
  }
  cg.putImageData(img, 0, 0);
  g.drawImage(c, 0, 0, W, H);
  const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, 'rgba(120,90,50,0)');
  v.addColorStop(1, 'rgba(120,90,50,.18)');
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
}

// ----- Imagem do usuário -----

export function photoBackground(bitmap) {
  return (g, W, H) => {
    const s = Math.max(W / bitmap.width, H / bitmap.height);
    const w = bitmap.width * s;
    const h = bitmap.height * s;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, (W - w) / 2, (H - h) / 2, w, h);
    // Escurece de leve para o texto branco ficar legível
    const o = g.createLinearGradient(0, 0, 0, H);
    o.addColorStop(0, 'rgba(0,0,0,.30)');
    o.addColorStop(0.5, 'rgba(0,0,0,.22)');
    o.addColorStop(1, 'rgba(0,0,0,.50)');
    g.fillStyle = o;
    g.fillRect(0, 0, W, H);
  };
}

/** Estampas disponíveis. fg = cor do texto; shadow = sombra no texto para legibilidade. */
export function patternList(coverHue) {
  return [
    { id: 'marble', label: 'bgMarble', fg: '#1d2025', shadow: true, shadowColor: 'rgba(255,255,255,.75)', draw: marble(false) },
    { id: 'marble-dark', label: 'bgMarbleDark', fg: '#ffffff', shadow: true, draw: marble(true) },
    { id: 'grid', label: 'bgGrid', fg: '#ffffff', shadow: true, draw: grid },
    { id: 'mountains', label: 'bgMountains', fg: '#ffffff', shadow: true, draw: mountains },
    { id: 'aurora', label: 'bgAurora', fg: '#ffffff', shadow: true, draw: aurora(coverHue) },
    { id: 'paper', label: 'bgPaper', fg: '#3a2e22', draw: paper },
  ];
}

export { grain };
