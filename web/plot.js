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

const extent = Math.ceil(radius * reach(2));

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

// Area of a unit pixel inside the edge, in cross-product coordinates.
// The cut is a triangle near a corner and a trapezoid through the middle.
function edgeCoverage(distance, major, minor) {
  const inset = (major + minor) / 2 - Math.abs(distance);
  const area = inset < minor ? (inset * inset) / (2 * major * minor) : 0.5 - Math.abs(distance) / major;
  return distance < 0 ? area : 1 - area;
}

function createFanBuffer(scale, maxValue = 2) {
  const half = Math.min(extent, Math.ceil(radius * reach(maxValue)) + 1);
  const side = 2 * half * scale;
  const bounds = [-half, -half, 2 * half, 2 * half];
  const tile = document.createElement('canvas');
  tile.width = tile.height = side;
  const ctx = tile.getContext('2d');
  return { tile, ctx, scale, side, bounds, pixels: ctx.createImageData(side, side) };
}

// Interpolate RGBA across the six triangles. Canvas linear gradients alone
// cannot reproduce both the colored tips and the common blue center.
function fan(values, { tile, ctx, scale, side, pixels }) {
  const data = pixels.data;
  data.fill(0);
  const tips = axes.map(([x, y], i) => {
    // The plot has a fixed 200-point range even when labels show raw scores.
    const r = radius * scale * reach(Math.min(values[i], 2));
    return [x * r, y * r, rgba(values[i])];
  });
  for (let i = 0; i < 6; i++) {
    const [ax, ay, a] = tips[i],
      [bx, by, b] = tips[(i + 1) % 6];
    const det = ax * by - ay * bx;
    const dx = Math.abs(bx - ax),
      dy = Math.abs(by - ay);
    const major = Math.max(dx, dy),
      minor = Math.min(dx, dy);
    const halfPixel = (major + minor) / (2 * det);
    const left = Math.floor(Math.min(0, ax, bx)),
      right = Math.ceil(Math.max(0, ax, bx)),
      bottom = Math.ceil(Math.max(0, ay, by));
    for (let y = Math.floor(Math.min(0, ay, by)); y < bottom; y++) {
      // Clip each scanline to the spokes and the outer edge's antialiasing band.
      // Round outwards so the same pixel-center tests decide boundary coverage.
      const cy = y + 0.5;
      const spokeA = (cy * ax) / ay,
        spokeB = (cy * bx) / by;
      let start = left,
        end = right;
      if (ay < 0) start = Math.max(start, Math.floor(spokeA));
      else end = Math.min(end, Math.ceil(spokeA));
      if (by > 0) start = Math.max(start, Math.floor(spokeB));
      else end = Math.min(end, Math.ceil(spokeB));
      const edge = (det + (major + minor) / 2 - cy * (ax - bx)) / (by - ay);
      if (by > ay) end = Math.min(end, Math.ceil(edge));
      if (by < ay) start = Math.max(start, Math.floor(edge));
      const row = (y + side / 2) * side + side / 2;
      for (let x = start; x < end; x++) {
        const u = ((x + 0.5) * by - cy * bx) / det,
          v = (ax * cy - ay * (x + 0.5)) / det;
        // Shared spokes only choose the triangle. Fade the outside edge alone.
        const w = 1 - u - v;
        if (u < 0 || v < 0 || w <= -halfPixel) continue;
        const offset = (row + x) * 4;
        data[offset] = 80 * w + a[0] * u + b[0] * v;
        data[offset + 1] = 80 * w + a[1] * u + b[1] * v;
        data[offset + 2] = 255 * w + a[2] * u + b[2] * v;
        data[offset + 3] = 255 * w + a[3] * u + b[3] * v;
        if (w < halfPixel) data[offset + 3] *= edgeCoverage(w * det, major, minor);
      }
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return tile;
}

// The reference hexagon has a 69-unit radius, with the overlay centered on it.
const unit = radius / 69;
const rimOffset = 1 / Math.cos(Math.PI / 6);

function hexagon(r, reverse = false) {
  const path = new Path2D();
  for (const [x, y] of axes) path.lineTo(x * (reverse ? -r : r), y * r);
  path.closePath();
  return path;
}

// Fill one compound path so intersecting lines never accumulate opacity.
function radarGrid() {
  const path = hexagon(69 + rimOffset);
  path.addPath(hexagon(69 - rimOffset, true));
  const spoke = new Path2D();
  spoke.rect(0, -0.5, 69, 1);
  for (const r of [17.5, 34.5, 51.5]) spoke.rect(r - 0.5, -2.5, 1, 5);
  for (const [x, y] of axes) {
    path.addPath(spoke, { a: x, b: y, c: -y, d: x });
  }
  return path;
}

const backdrop = hexagon((69 + rimOffset) * unit);
const grid = radarGrid();

function layer(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 600, 600);
  ctx.clearRect(-300, -300, 600, 600);
  return ctx;
}

function drawBase(ctx, values, buffer) {
  ctx.fillStyle = 'rgba(0,0,0,.70)';
  ctx.fill(backdrop);
  const polygon = fan(values, buffer);
  ctx.drawImage(polygon, ...buffer.bounds);
  return polygon;
}

function draw(canvas, values, animationBuffer) {
  const ctx = layer(canvas);
  // Final renders only need space for the longest tip and its antialiased edge.
  const buffer = animationBuffer ?? createFanBuffer(2, Math.max(...values));
  const polygon = drawBase(ctx, values, buffer);
  // Keep the pulsing glow beneath the text. PNGs use a single canvas.
  if (canvas.isConnected) {
    layer(document.getElementById('glow')).drawImage(polygon, ...buffer.bounds);
    overlay(layer(document.getElementById('labels')), values);
  } else {
    overlay(ctx, values);
  }
  if (!animationBuffer) polygon.width = 0;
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

function drawGrid(ctx) {
  ctx.scale(unit, unit);
  ctx.fillStyle = 'rgba(255,255,255,.59)';
  ctx.fill(grid);
}

function favicon() {
  // Clockwise from NOTES. Fit the longest tip just inside the icon.
  const values = [49, 93, 130, 120, 138, 100].map((score) => score / 100);
  const icon = document.createElement('canvas');
  icon.width = icon.height = 64;
  const ctx = icon.getContext('2d');
  const scale = 31 / (radius * reach(Math.max(...values)));
  ctx.setTransform(scale, 0, 0, scale, 32, 32);
  ctx.imageSmoothingQuality = 'high';
  drawBase(ctx, values, createFanBuffer(128 / extent));
  drawGrid(ctx);
  // A second pass boosts opacity at tab size while keeping the corners clear.
  ctx.resetTransform();
  ctx.drawImage(icon, 0, 0);
  return icon.toDataURL();
}

function overlay(ctx, values) {
  drawGrid(ctx);
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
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
    ctx.strokeStyle = '#03060e';
    ctx.fillStyle = '#f4f8ff';
    ctx.lineWidth = 3;
    ctx.font = '900 11.5px RadarLabels, sans-serif';
    const value = Math.round(values[i] * 100);
    const numberY = y + 13 + 11.5 * (widths.length - 1);
    ctx.strokeText(value, x, numberY);
    ctx.fillText(value, x, numberY);
  }
}
