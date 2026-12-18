const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas');
let current,
  worker,
  frame,
  copyTimer,
  displayed = metrics.map(() => 0);

const gpuError = 'Unable to render the radar. A compatible browser and GPU with WebGL are required.';

function rendererUnavailable() {
  $('status').textContent = gpuError;
  $('export').disabled = true;
  canvas.parentElement.style.visibility = 'hidden';
}

function rendererRestored() {
  if ($('status').textContent === gpuError) $('status').textContent = '';
  $('export').disabled = false;
  canvas.parentElement.style.visibility = '';
  if (current) drawLive(displayed);
  setFavicon();
}

function animate(scores, instant) {
  cancelAnimationFrame(frame);
  const target = metrics.map(([key]) => scores[key] / 100);
  const start = performance.now();
  let completed = 0;
  function advance(now, initial = false) {
    // Count easing steps from the start so fractional frame time isn't lost.
    const due = Math.round(((now - start) * 60) / 1000);
    if (!initial && due <= completed) {
      frame = requestAnimationFrame(advance);
      return;
    }
    // Bound catch-up work after a suspended tab resumes.
    const stop = Math.min(due, completed + 10);
    for (; completed < stop; completed++) {
      displayed = displayed.map((x, i) => {
        const diff = target[i] - x;
        return x + Math.sign(diff) * Math.min(Math.abs(diff), Math.max(Math.abs(diff) * 0.16, 0.001));
      });
    }
    const done = instant || displayed.every((v, i) => Math.abs(target[i] - v) < 0.00001);
    if (done) displayed = target;
    drawLive(displayed, done);
    if (!done) frame = requestAnimationFrame(advance);
  }
  advance(start, true);
}

function updateScores(instant) {
  const scores = {};
  for (const [key] of metrics) {
    scores[key] = $('cap').checked ? Math.min(current.raw[key], 200) : current.raw[key];
  }
  if (current.scores && metrics.every(([key]) => current.scores[key] === scores[key])) return;
  current.scores = scores;
  canvas.setAttribute(
    'aria-label',
    metrics.map(([key, label]) => label + ' ' + scores[key]).join(', '),
  );
  animate(scores, instant);
  clearTimeout(copyTimer);
  $('copy-label').textContent = 'Copy values';
}

function show(name, data) {
  current = { file: name, raw: data.scores };
  $('filename').textContent = name;
  $('filename').title = name + ' - Choose another chart';
  $('upload').inert = true;
  $('visual').inert = false;
  $('bpm').textContent = [...new Set(data.bpm.map((x) => +x.toFixed(2)))].join('\u2013') + ' BPM';
  const seconds = Math.round(data.duration);
  $('duration').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  updateScores(matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function busy(active) {
  $('choose').disabled = active;
  $('filename').disabled = active;
  if (current) $('status').textContent = active ? 'Analyzing chart\u2026' : '';
  $('prompt').textContent = active ? 'Analyzing chart\u2026' : 'Browse files';
}

function startWorker() {
  const url = URL.createObjectURL(new Blob([analyzerSource], { type: 'text/javascript' }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function analyze(file) {
  if (!file || $('choose').disabled) return;
  if (!/\.(vox|kson|ksh)$/i.test(file.name) || !file.size || file.size > 16 * 1024 * 1024) {
    $('status').textContent = 'Choose a non-empty VOX, KSON or KSH file up to 16 MB.';
    return;
  }
  $('status').textContent = '';
  busy(true);
  function failed(message) {
    busy(false);
    $('status').textContent = message;
  }
  try {
    worker ??= startWorker();
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      failed('The analyzer could not start. Reload and try again.');
    };
    worker.onmessage = ({ data: { error, data } }) => {
      if (error) return failed(error);
      busy(false);
      show(file.name, data);
    };
    const bytes = await file.arrayBuffer();
    worker.postMessage({ name: file.name, bytes }, [bytes]);
  } catch {
    failed(
      worker ? 'Unable to open this file.' : 'The analyzer could not start. Reload and try again.',
    );
  }
}

const info = $('info');
const tip = $('cap-tip');
info.onfocus = info.onmouseenter = () => {
  tip.hidden = false;
};
info.onblur = info.onmouseleave = () => {
  tip.hidden = true;
};
info.onclick = () => {
  info.focus();
  tip.hidden = false;
};
info.onkeydown = (event) => {
  if (event.key === 'Escape') tip.hidden = true;
};

$('cap').onchange = () => updateScores(true);
$('choose').onclick = $('filename').onclick = () => $('file').click();
$('file').onchange = (e) => {
  analyze(e.target.files[0]);
  e.target.value = '';
};
window.ondragover = (e) => {
  e.preventDefault();
  document.body.classList.add('drag');
};
window.ondragleave = (e) => {
  if (!e.relatedTarget) document.body.classList.remove('drag');
};
window.ondrop = (e) => {
  e.preventDefault();
  document.body.classList.remove('drag');
  analyze(e.dataTransfer.files[0]);
};
$('copy').onclick = async () => {
  const text = JSON.stringify({ radar: current.scores }, null, 2).slice(2, -2);
  try {
    await navigator.clipboard.writeText(text);
    clearTimeout(copyTimer);
    $('copy-label').textContent = 'Copied!';
    copyTimer = setTimeout(() => ($('copy-label').textContent = 'Copy values'), 1600);
  } catch {
    window.prompt('Copy radar values', text);
  }
};

$('export').onclick = () => {
  const png = document.createElement('canvas');
  png.width = canvas.width;
  png.height = canvas.height;
  const values = metrics.map(([key]) => current.scores[key] / 100);
  if (!drawExport(png, values)) return;
  const link = document.createElement('a');
  link.download = current.file.replace(/\.[^.]+$/, '') + '-radar.png';
  png.toBlob((blob) => {
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
};

// Cache fallback text while loading. Only a successful load changes the glyphs.
document.fonts.load('900 16px RadarLabels').then(
  () => {
    captionsReady = false;
    if (current) liveOverlay(displayed);
  },
  () => {
    // Keep the cached sans-serif captions if RadarLabels is unavailable.
  },
);

let iconStarted = false;
function setFavicon() {
  if (iconStarted) return;
  iconStarted = true;
  document.removeEventListener('visibilitychange', backgroundIcon);
  const icon = document.querySelector('link[rel="icon"]');
  const key = 'sdvx-radar:icon:v4';
  try {
    const cached = localStorage.getItem(key);
    if (cached?.startsWith('data:image/png;base64,')) {
      icon.href = cached;
      return;
    }
  } catch {
    // Storage can be disabled on local files or in private browsing.
  }
  const image = favicon();
  if (!image) {
    iconStarted = false;
    return rendererUnavailable();
  }
  image.toBlob((blob) => {
    if (!blob) return;
    const reader = new FileReader();
    reader.onload = () => {
      icon.href = reader.result;
      try {
        localStorage.setItem(key, reader.result);
      } catch {
        // The icon still works without a cache.
      }
    };
    reader.readAsDataURL(blob);
  });
}

// Hidden tabs may not paint until focused. Start the icon independently there.
function backgroundIcon() {
  if (document.hidden) setTimeout(setFavicon, 0);
}
document.addEventListener('visibilitychange', backgroundIcon);
backgroundIcon();

// On cache misses the favicon already warmed the shader.
function warmMesh() {
  if (mesh === undefined && !renderMesh(axes.map(() => 1))) rendererUnavailable();
}

// A first paint of a 2D canvas can stall Floorp. Clear the empty score
// layer while idle so this happens before the polygon starts moving.
function warmScores() {
  if (!current) layer($('labels'));
}

// Keep preparation off the upload page's first paint path.
let paintObserver;
// Some browsers advertise paint timing but never deliver the entry.
let warmupTimer = setTimeout(scheduleWarmup, 3000);
function scheduleWarmup() {
  if (warmupTimer === undefined) return;
  clearTimeout(warmupTimer);
  warmupTimer = undefined;
  paintObserver?.disconnect();
  for (const task of [warmScores, setFavicon, warmMesh, prepareCaptions]) {
    if (window.requestIdleCallback) window.requestIdleCallback(task, { timeout: 1000 });
    else setTimeout(task, 0);
  }
}

if (window.PerformanceObserver?.supportedEntryTypes?.includes('paint')) {
  paintObserver = new PerformanceObserver((entries) => {
    if (!entries.getEntriesByName('first-contentful-paint').length) return;
    scheduleWarmup();
  });
  paintObserver.observe({ type: 'paint', buffered: true });
} else {
  requestAnimationFrame(() => requestAnimationFrame(scheduleWarmup));
}
