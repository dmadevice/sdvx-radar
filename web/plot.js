const metrics = [
  ['notes', 'NOTES', '#00fff2', '#002c2a'],
  ['peak', 'PEAK', '#ff003f', '#2c000b'],
  ['tsumami', 'TSUMAMI', '#ff00ca', '#2c0023'],
  ['tricky', 'TRICKY', '#f9ff00', '#2b2c00'],
  ['handtrip', 'HAND-TRIP', '#ba66ff', '#18002c'],
  ['onehand', 'ONE-HAND', '#00ff74', '#002c14'],
];

const axes = metrics.map((_, i) => [Math.sin((i * Math.PI) / 3), -Math.cos((i * Math.PI) / 3)]);
const radius = 170;
const reach = (x) => (x > 1 ? 1 + 0.65 * (x - 1) : Math.max(0.1, x));
const clamp = (x) => Math.min(1, Math.max(0, x));

function rgba(v) {
  const mid = clamp((v - 0.75) * 4),
    hot = clamp((v - 1) * 2);
  return [
    60 + 20 * mid + 175 * hot,
    112.5 + 37.5 * mid - 150 * hot,
    255 - 230 * hot,
    150 + 50 * clamp(v) + 30 * clamp((v - 1.11) / 0.16),
  ].map(Math.floor);
}

// The overlay spans 69 units. The background texture has a slightly taller
// hexagon than a regular one, with a two-pixel inset border.
const unit = radius / 69;

function hexagon(halfWidth, reverse = false) {
  const x = reverse ? -halfWidth : halfWidth;
  const y = (halfWidth * 70) / 60;
  const path = new Path2D();
  path.moveTo(0, -y);
  path.lineTo(x, -y / 2);
  path.lineTo(x, y / 2);
  path.lineTo(0, y);
  path.lineTo(-x, y / 2);
  path.lineTo(-x, -y / 2);
  path.closePath();
  return path;
}

const backdrop = hexagon(60 * unit);

// One nonzero fill keeps the rim, spokes and ticks uniform at intersections.
function radarGrid() {
  const path = hexagon(60);
  path.addPath(hexagon(58, true));
  const spoke = new Path2D();
  // End inside the rim so the square tips never touch its outer silhouette.
  spoke.rect(0, -0.5, 68.5, 1);
  for (const r of [17.5, 34.5, 51.5]) spoke.rect(r - 0.5, -2.5, 1, 5);
  for (const [x, y] of axes) {
    path.addPath(spoke, { a: x, b: y, c: -y, d: x });
  }
  return path;
}

const grid = radarGrid();

// Firefox moves a canvas of changing text off the GPU after a few frames, which
// stalls the animation, so keep its scores in memory from the start. In Chrome
// that would upload the whole canvas for every change.
const softwareText = CSS.supports('-moz-appearance', 'none');

function layer(canvas) {
  const ctx = canvas.getContext('2d', {
    willReadFrequently: softwareText && canvas.id === 'labels',
  });
  ctx.setTransform(2, 0, 0, 2, 600, 600);
  ctx.clearRect(-300, -300, 600, 600);
  return ctx;
}

function fanTips(values) {
  return axes.map(([x, y], i) => {
    const r = radius * reach(Math.min(values[i], 2));
    return [x * r, y * r, rgba(values[i])];
  });
}

// Hardware interpolation of straight RGBA, premultiplied only after interpolation.
function createMesh(id) {
  // Displayed directly, so an animation frame needs no copy out of WebGL.
  const tile = $(id);
  const gl = tile.getContext('webgl', { antialias: false, depth: false });
  if (!gl) return null;
  function initialize() {
    // The clip bounds and AA distances are measured in 1200px framebuffer units.
    if (
      gl.drawingBufferWidth === tile.width &&
      gl.drawingBufferHeight === tile.height &&
      gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision
    ) {
      const render = compileMesh(gl, tile);
      if (render) return render;
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }
  let render = initialize();
  if (!render) return null;
  tile.addEventListener('webglcontextlost', (event) => {
    if (!render) return;
    event.preventDefault();
    render = null;
    rendererUnavailable();
  });
  tile.addEventListener('webglcontextrestored', () => {
    render = initialize();
    if (render) rendererRestored();
  });
  return (tips) => (render && !gl.isContextLost() ? render(tips) : null);
}

function compileMesh(gl, tile) {
  const program = gl.createProgram();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `
    attribute vec2 position;
    attribute vec4 color;
    attribute vec2 edge;
    attribute vec4 bounds;
    varying highp vec4 limits;
    varying highp vec4 tint;
    varying highp vec2 coverage;
    void main() {
      // Extend every spoke by the same factor so adjacent triangles still share
      // endpoints. Even the smallest triangle has a 29px altitude at 1200px.
      const float expand = 1.04;
      const vec4 origin = vec4(80., 80., 255., 255.);
      gl_Position = vec4(position * expand / vec2(300., -300.), 0., 1.);
      tint = origin + (color - origin) * expand;
      float w = position == vec2(0.) ? 1. : 1. - expand;
      coverage = vec2(w * edge.x, edge.y);
      limits = bounds;
    }`);
  attach(gl.FRAGMENT_SHADER, `
    precision highp float;
    varying vec4 tint;
    varying vec2 coverage;
    varying vec4 limits;
    void main() {
      // Clip to the original triangle bounds at acute tips, where extending an
      // edge past its endpoint would otherwise color extra pixels.
      vec2 p = vec2(gl_FragCoord.x - 600., 600. - gl_FragCoord.y);
      if (any(lessThan(p, limits.xy)) || any(greaterThan(p, limits.zw))) discard;
      // Area covered by the outer edge, in units of the edge's major axis.
      float d = coverage.x;
      float minor = coverage.y;
      float inset = 0.5 * (1.0 + minor) - abs(d);
      float alpha = 1.0;
      if (inset <= 0.0) {
        if (d < 0.0) discard;
      } else {
        float area = inset < minor ? inset * inset / (2.0 * minor) : 0.5 - abs(d);
        alpha = d < 0.0 ? area : 1.0 - area;
      }
      // Match ImageData's 8-bit straight color before premultiplication.
      vec4 c = clamp(floor(tint + 0.5), 0.0, 255.0);
      c.a = floor(c.a * alpha + 0.5) / 255.0;
      gl_FragColor = vec4(c.rgb * (c.a / 255.0), c.a);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, offset] of [
    ['position', 2, 0],
    ['color', 4, 8],
    ['edge', 2, 24],
    ['bounds', 4, 32],
  ]) {
    const index = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, 48, offset);
  }
  // Each triangle has its own edge equation. Keep all six in one draw.
  const vertices = new Float32Array(6 * 3 * 12);
  return (tips) => {
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!tips) return tile;
    for (let i = 0; i < 6; i++) {
      const [ax, ay, a] = tips[i],
        [bx, by, b] = tips[(i + 1) % 6];
      const dx = Math.abs(bx - ax),
        dy = Math.abs(by - ay);
      const major = Math.max(dx, dy);
      const height = (2 * (ax * by - ay * bx)) / major;
      const slope = Math.min(dx, dy) / major;
      const edge = [
        height,
        slope,
        Math.floor(2 * Math.min(0, ax, bx)),
        Math.floor(2 * Math.min(0, ay, by)),
        Math.ceil(2 * Math.max(0, ax, bx)),
        Math.ceil(2 * Math.max(0, ay, by)),
      ];
      vertices.set([0, 0, 80, 80, 255, 255, ...edge], i * 36);
      vertices.set([ax, ay, ...a, ...edge], i * 36 + 12);
      vertices.set([bx, by, ...b, ...edge], i * 36 + 24);
    }
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 18);
    return tile;
  };
}

// Undefined until first use, null if WebGL is unavailable. The glow has its own
// context because drawing the mesh twice is far cheaper than copying it.
const meshes = {};
// Without values, only clears the canvas.
function renderMesh(values, id = 'mesh') {
  if (meshes[id] === undefined) meshes[id] = createMesh(id);
  return meshes[id]?.(values && fanTips(values));
}

function drawBackdrop(ctx) {
  ctx.fillStyle = 'rgba(0,0,0,.70)';
  ctx.fill(backdrop);
  ctx.save();
  ctx.scale(unit, unit);
  drawGrid(ctx, gridBehind);
  ctx.restore();
}

function drawBase(ctx, tile) {
  drawBackdrop(ctx);
  ctx.drawImage(tile, -300, -300, 600, 600);
}

// Constrain compositor damage to the mesh.
// Coordinates span -300..300. Leave 1% around the tips for edge filtering.
function glowClip(values) {
  const tips = fanTips(values);
  const x = tips.map(([x]) => x);
  const y = tips.map(([, y]) => y);
  const inset = (extent) => Math.floor(49 - extent / 6) + '%';
  const edges = [-Math.min(...y), Math.max(...x), Math.max(...y), -Math.min(...x)];
  return 'inset(' + edges.map(inset).join(' ') + ')';
}

function drawLive(values, settled = true) {
  const glow = renderMesh(values, 'glow');
  if (!renderMesh(values) || !glow) return rendererUnavailable();
  if (settled) glow.style.clipPath = glowClip(values);
  liveOverlay(values);
}

function drawExport(png, values) {
  const tile = renderMesh(values);
  if (!tile) return rendererUnavailable();
  const ctx = layer(png);
  drawBase(ctx, tile);
  drawCaptions(prepareText(ctx), values);
  return true;
}

// Label center, first line height from center, and widths in overlay units.
const layout = [
  [0, -92, [38]],
  [81.5, -51, [33]],
  [69.5, 53, [57]],
  [-0.5, 92, [43]],
  [-80.5, 53, [35, 26]],
  [-79.5, -62, [25, 35]],
];

// Keep 20% of the grid over the polygon. Outside it, the two passes
// composite to the original track overlay opacity of 128/255.
const gridAlpha = 128 / 255;
const gridFront = gridAlpha * 0.2;
const gridBehind = (gridAlpha - gridFront) / (1 - gridFront);

function drawGrid(ctx, alpha = gridFront) {
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  ctx.fill(grid);
}

function favicon() {
  const values = [0.49, 0.93, 1.3, 1.2, 1.38, 1];
  const tile = renderMesh(values);
  if (!tile) return null;
  const icon = document.createElement('canvas');
  icon.width = icon.height = 64;
  const ctx = icon.getContext('2d');
  const scale = 31 / (radius * reach(Math.max(...values)));
  ctx.setTransform(scale, 0, 0, scale, 32, 32);
  ctx.imageSmoothingQuality = 'high';
  drawBase(ctx, tile);
  ctx.scale(unit, unit);
  drawGrid(ctx);
  // Boost opacity at tab size while keeping the corners transparent.
  ctx.resetTransform();
  ctx.drawImage(icon, 0, 0);
  return icon;
}

function prepareText(ctx) {
  ctx.scale(unit, unit);
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  return ctx;
}

function drawCaptions(ctx, values) {
  drawGrid(ctx);
  for (const [i, [, label, color, outline]] of metrics.entries()) {
    const [x, y, widths] = layout[i];
    ctx.fillStyle = color;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    ctx.font = '900 10px RadarLabels, sans-serif';
    label.split('-').forEach((part, j) => {
      // The two-line labels share a right edge.
      const center = x + (Math.max(...widths) - widths[j]) / 2;
      ctx.save();
      ctx.translate(center, y + 11.5 * j);
      ctx.scale(widths[j] / ctx.measureText(part).width, 1);
      ctx.strokeText(part, 0, 0);
      ctx.fillText(part, 0, 0);
      ctx.restore();
    });
    if (values) {
      scoreStyle(ctx);
      drawScore(ctx, values, i);
    }
  }
}

function scoreStyle(ctx) {
  ctx.strokeStyle = '#03060e';
  ctx.fillStyle = '#f4f8ff';
  ctx.lineWidth = 3;
  ctx.font = '900 11.5px RadarLabels, sans-serif';
}

function drawScore(ctx, values, i) {
  const [x, y, widths] = layout[i];
  const value = Math.round(values[i] * 100);
  const numberY = y + 13 + 11.5 * (widths.length - 1);
  ctx.strokeText(value, x, numberY);
  ctx.fillText(value, x, numberY);
}

// Keep the backdrop, grid and metric names on their own layers around the mesh.
// Only scores change, and only when their rounded values do.
let captionsReady = false;
let shownScores;
function prepareCaptions() {
  if (captionsReady) return;
  drawBackdrop(layer(canvas));
  drawCaptions(prepareText(layer($('captions'))));
  captionsReady = true;
  shownScores = '';
}

function liveOverlay(values) {
  prepareCaptions();
  const scores = values.map((v) => Math.round(v * 100)).join();
  if (scores === shownScores) return;
  shownScores = scores;
  const ctx = prepareText(layer($('labels')));
  scoreStyle(ctx);
  for (let i = 0; i < layout.length; i++) drawScore(ctx, values, i);
}
