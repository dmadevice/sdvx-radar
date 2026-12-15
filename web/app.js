const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas');
document.fonts.load('900 16px RadarLabels');
let current,
  worker,
  frame,
  copyTimer,
  displayed = metrics.map(() => 0);

function animate(scores, instant) {
  cancelAnimationFrame(frame);
  const target = metrics.map(([key]) => scores[key] / 100);
  // Only pending animation frames keep this scratch buffer alive.
  let buffer;
  const start = performance.now();
  let completed = 0;
  function advance(now) {
    // Count easing steps from the start so fractional frame time isn't lost.
    const due = Math.round(((now - start) * 60) / 1000);
    if (buffer && due <= completed) {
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
    if (done) {
      displayed = target;
      if (buffer) buffer.tile.width = 0;
      buffer = null;
    } else if (buffer) buffer.pixels.data.fill(0);
    else buffer = createFanBuffer(1);
    draw(canvas, displayed, buffer);
    if (!done) frame = requestAnimationFrame(advance);
  }
  advance(start);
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
  draw(
    png,
    metrics.map(([key]) => current.scores[key] / 100),
  );
  const link = document.createElement('a');
  link.download = current.file.replace(/\.[^.]+$/, '') + '-radar.png';
  png.toBlob((blob) => {
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
};

document.fonts.ready.then(() => {
  if (current) draw(canvas, displayed);
});

function setFavicon() {
  const icon = document.querySelector('link[rel="icon"]');
  const key = 'sdvx-radar:icon:v2';
  let png;
  try {
    png = localStorage.getItem(key);
    if (!png?.startsWith('data:image/png;base64,')) {
      png = favicon();
      localStorage.setItem(key, png);
    }
  } catch {
    // Local files and private browsing can disable storage.
  }
  icon.href = png || favicon();
}

setFavicon();
