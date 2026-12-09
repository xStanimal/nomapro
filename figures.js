/* =========================================================
   GRAFIKEN IM ARBEITSBLATT
   Die KI liefert nur Daten (kind + spec), die App zeichnet daraus SVG.
   Es wird nie fremdes SVG/HTML übernommen: alle Texte gehen über textContent.
   Die Daten liegen am <figure> in data-figure, beim Laden wird neu gezeichnet.
   ========================================================= */

const FIG_NS = 'http://www.w3.org/2000/svg';
const FIG_W = 700;                      // viewBox-Breite = 186 mm Satzbreite
const FIG_MM = 186 / FIG_W;             // mm pro SVG-Einheit
const FIG_FONT = 13;                    // ≈ 9,8 pt im Druck
const FIGURE_SIZES = { small: 55, medium: 80, large: 115 };  // max. Höhe in mm
const FIGURE_SIZE_LABELS = { small: 'Klein', medium: 'Mittel', large: 'Groß' };

/* ---------- SVG-Grundbausteine ---------- */

function svgEl(tag, attrs, parent) {
  const el = document.createElementNS(FIG_NS, tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== false) el.setAttribute(k, String(v));
  });
  if (parent) parent.appendChild(el);
  return el;
}

function figNum(n, digits = 2) {
  if (!Number.isFinite(n)) return '';
  const r = Math.round(n * 10 ** digits) / 10 ** digits;
  return String(r).replace('-', '−').replace('.', ',');
}

/* Grobe Textbreite (Arial/Helvetica, gemischter Text) */
function figTextWidth(text, size = FIG_FONT) {
  let w = 0;
  for (const ch of String(text)) {
    if (/[iljtfI.,;:!|' ]/.test(ch)) w += 0.3;
    else if (/[mwMWÄÖÜ%@]/.test(ch)) w += 0.85;
    else if (/[A-ZÄÖÜ0-9]/.test(ch)) w += 0.64;
    else w += 0.53;
  }
  return w * size;
}

function figWrap(text, maxWidth, size = FIG_FONT) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  words.forEach(word => {
    const next = cur ? cur + ' ' + word : word;
    if (cur && figTextWidth(next, size) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else {
      cur = next;
    }
  });
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/* Mehrzeiliger Text; y ist die Mitte des Textblocks (valign 'middle') oder die erste Grundlinie ('top') */
function svgText(parent, x, y, text, opts = {}) {
  const size = opts.size || FIG_FONT;
  const lines = opts.maxWidth ? figWrap(text, opts.maxWidth, size) : [String(text ?? '')];
  const lh = size * 1.2;
  let y0 = y;
  if (opts.valign === 'middle') y0 = y - ((lines.length - 1) * lh) / 2 + size * 0.35;
  if (opts.valign === 'bottom') y0 = y - (lines.length - 1) * lh;
  const t = svgEl('text', {
    x, y: y0,
    'text-anchor': opts.anchor || 'start',
    'font-size': size,
    'font-weight': opts.weight,
    class: opts.cls,
    transform: opts.rotate ? `rotate(${opts.rotate} ${x} ${y})` : undefined
  }, parent);
  lines.forEach((line, i) => {
    const ts = svgEl('tspan', { x, dy: i === 0 ? 0 : lh }, t);
    ts.textContent = line;
  });
  return { el: t, lines: lines.length, height: lines.length * lh, width: Math.max(...lines.map(l => figTextWidth(l, size))) };
}

/* Beschriftung, die im Schülerblatt eine Lücke ist und in der Lösung den Text zeigt */
function svgLabel(parent, x, y, text, opts = {}) {
  if (!opts.blank) return svgText(parent, x, y, text, opts);
  const size = opts.size || FIG_FONT;
  const w = Math.max(70, Math.min(opts.maxWidth || 160, figTextWidth(text, size) + 16));
  const lines = opts.maxWidth ? figWrap(text, opts.maxWidth, size) : [String(text)];
  const h = lines.length * size * 1.2;
  let top = y - size;
  if (opts.valign === 'middle') top = y - h / 2;
  if (opts.valign === 'bottom') top = y - h;
  let x0 = x;
  if (opts.anchor === 'middle') x0 = x - w / 2;
  if (opts.anchor === 'end') x0 = x - w;
  const g = svgEl('g', {}, parent);
  svgEl('line', { x1: x0, y1: top + h + 3, x2: x0 + w, y2: top + h + 3, class: 'fig-blank-line fig-stu' }, g);
  const sol = svgText(g, x, y, text, { ...opts, cls: ((opts.cls || '') + ' fig-sol-text fig-sol').trim() });
  return { el: g, lines: sol.lines, height: h, width: Math.max(w, sol.width) };
}

function svgArrowHead(parent, x, y, angle, size = 8, cls = 'fig-arrowhead') {
  const a1 = angle + Math.PI * 0.85;
  const a2 = angle - Math.PI * 0.85;
  const pts = [
    [x, y],
    [x + size * Math.cos(a1), y + size * Math.sin(a1)],
    [x + size * Math.cos(a2), y + size * Math.sin(a2)]
  ];
  return svgEl('polygon', { points: pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '), class: cls }, parent);
}

/* „Schöne" Achseneinteilung */
function figNiceStep(range, targetTicks = 6) {
  if (!(range > 0)) return 1;
  const raw = range / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const nice = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  return nice * mag;
}

function figToNumber(v, fallback = NaN) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(',', '.').replace('−', '-'));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function figArr(v) {
  return Array.isArray(v) ? v : [];
}

function figStr(v) {
  return v === undefined || v === null ? '' : String(v);
}

/* ---------- Sicherer Formel-Parser (kein eval) ---------- */

const FIG_MATH_FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sqrt: Math.sqrt, wurzel: Math.sqrt, abs: Math.abs, betrag: Math.abs, ln: Math.log, log: Math.log10, lg: Math.log10,
  exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign
};
const FIG_MATH_CONSTS = { pi: Math.PI, e: Math.E };

function compileMathExpr(src) {
  const s = String(src || '')
    .replace(/^\s*[a-z]\s*\(\s*x\s*\)\s*=/i, '')   // "f(x) =" abschneiden
    .replace(/^\s*y\s*=/i, '')
    .replace(/[−–]/g, '-').replace(/[·×]/g, '*').replace(/÷/g, '/').replace(/²/g, '^2').replace(/³/g, '^3')
    .replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/,/g, '.')
    .toLowerCase();
  const tokens = [];
  const re = /\s*(\d+\.?\d*|\.\d+|[a-z]+|\*\*|[+\-*/^()|])/y;
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < s.length) {
    const start = re.lastIndex;
    m = re.exec(s);
    if (!m) {
      if (/^\s*$/.test(s.slice(start))) break;
      throw new Error('Unbekanntes Zeichen in Formel: ' + s.slice(start, start + 5));
    }
    tokens.push(m[1] === '**' ? '^' : m[1]);
  }
  // Bezeichner wie "xsin" oder "pix" in bekannte Teile zerlegen
  const split = [];
  tokens.forEach(t => {
    if (!/^[a-z]+$/.test(t) || t === 'x' || FIG_MATH_FUNCS[t] || FIG_MATH_CONSTS[t] !== undefined) return split.push(t);
    let rest = t;
    while (rest) {
      const name = [...Object.keys(FIG_MATH_FUNCS), ...Object.keys(FIG_MATH_CONSTS), 'x']
        .sort((a, b) => b.length - a.length).find(n => rest.startsWith(n));
      if (!name) throw new Error('Unbekannter Name in Formel: ' + t);
      split.push(name);
      rest = rest.slice(name.length);
    }
  });

  let pos = 0;
  const peek = () => split[pos];
  const next = () => split[pos++];
  const expect = (t) => { if (next() !== t) throw new Error('Formel unvollständig'); };
  const startsPrimary = (t) => t !== undefined && (/^[\d.]/.test(t) || /^[a-z]/.test(t) || t === '(');

  function parseExpr() {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = parseTerm();
      const l = left;
      left = op === '+' ? (x) => l(x) + right(x) : (x) => l(x) - right(x);
    }
    return left;
  }
  function parseTerm() {
    let left = parseUnary();
    for (;;) {
      const t = peek();
      if (t === '*' || t === '/') {
        next();
        const right = parseUnary();
        const l = left;
        left = t === '*' ? (x) => l(x) * right(x) : (x) => l(x) / right(x);
      } else if (startsPrimary(t)) {
        const right = parsePower();      // implizite Multiplikation: 2x, 3(x+1)
        const l = left;
        left = (x) => l(x) * right(x);
      } else {
        return left;
      }
    }
  }
  function parseUnary() {
    if (peek() === '-') { next(); const v = parseUnary(); return (x) => -v(x); }
    if (peek() === '+') { next(); return parseUnary(); }
    return parsePower();
  }
  function parsePower() {
    const base = parsePrimary();
    if (peek() === '^') {
      next();
      const exp = parseUnary();
      return (x) => Math.pow(base(x), exp(x));
    }
    return base;
  }
  function parsePrimary() {
    const t = next();
    if (t === undefined) throw new Error('Formel unvollständig');
    if (/^[\d.]/.test(t)) { const v = parseFloat(t); return () => v; }
    if (t === 'x') return (x) => x;
    if (FIG_MATH_CONSTS[t] !== undefined) { const v = FIG_MATH_CONSTS[t]; return () => v; }
    if (FIG_MATH_FUNCS[t]) {
      const fn = FIG_MATH_FUNCS[t];
      if (peek() === '(') { next(); const a = parseExpr(); expect(')'); return (x) => fn(a(x)); }
      const a = parsePower();             // sin x
      return (x) => fn(a(x));
    }
    if (t === '(') { const a = parseExpr(); expect(')'); return a; }
    if (t === '|') { const a = parseExpr(); expect('|'); return (x) => Math.abs(a(x)); }
    throw new Error('Unerwartetes Zeichen in Formel: ' + t);
  }

  const fn = parseExpr();
  if (pos < split.length) throw new Error('Formel konnte nicht gelesen werden: ' + src);
  return fn;
}

/* ---------- Renderer: Diagramm (Balken, Linie, Kreis) ---------- */

function renderChartFigure(spec, ctx) {
  const type = ['bar', 'line', 'pie', 'hbar', 'stacked'].includes(spec.type) ? spec.type : 'bar';
  const categories = figArr(spec.categories).map(figStr);
  const series = figArr(spec.series).map(s => ({
    name: figStr(s?.name),
    values: figArr(s?.values).map(v => figToNumber(v, NaN))
  })).filter(s => s.values.length);
  if (!series.length) throw new Error('Diagramm ohne Werte');
  const unit = figStr(spec.unit);
  const studentDraws = !!spec.studentDraws;
  const dataCls = studentDraws ? 'fig-sol' : '';

  const svg = ctx.svg;
  let y = 4;
  if (spec.title) {
    const t = svgText(svg, FIG_W / 2, y + FIG_FONT + 1, spec.title, { anchor: 'middle', weight: 700, size: 14, maxWidth: FIG_W - 20 });
    y += t.height + 6;
  }

  if (type === 'pie') return renderPie(svg, y, categories, series[0], unit, dataCls, spec);

  // Legende oben bei mehreren Reihen
  if (series.length > 1) {
    let lx = 0;
    const items = series.map((s, i) => ({ s, i, w: 22 + figTextWidth(s.name, 12) + 18 }));
    const total = items.reduce((a, b) => a + b.w, 0);
    lx = Math.max(0, (FIG_W - total) / 2);
    items.forEach(({ s, i, w }) => {
      if (type === 'line') {
        svgEl('line', { x1: lx, y1: y + 8, x2: lx + 18, y2: y + 8, class: `fig-line fig-s${(i % 6) + 1}` }, svg);
      } else {
        svgEl('rect', { x: lx, y: y + 2, width: 14, height: 12, class: `fig-bar fig-s${(i % 6) + 1}` }, svg);
      }
      svgText(svg, lx + 22, y + 12, s.name, { size: 12 });
      lx += w;
    });
    y += 24;
  }

  const n = Math.max(categories.length, ...series.map(s => s.values.length));
  const cats = Array.from({ length: n }, (_, i) => categories[i] ?? '');
  const horizontal = type === 'hbar';

  // Wertebereich
  let vals = series.flatMap(s => s.values.filter(Number.isFinite));
  if (type === 'stacked') {
    vals = cats.map((_, i) => series.reduce((sum, s) => sum + (Number.isFinite(s.values[i]) && s.values[i] > 0 ? s.values[i] : 0), 0));
  }
  let vMin = Math.min(0, ...vals);
  let vMax = Math.max(0, ...vals);
  if (Number.isFinite(figToNumber(spec.yMin))) vMin = figToNumber(spec.yMin);
  if (Number.isFinite(figToNumber(spec.yMax))) vMax = figToNumber(spec.yMax);
  if (vMax === vMin) vMax = vMin + 1;
  const step = figNiceStep(vMax - vMin, 6);
  vMin = Math.floor(vMin / step + 1e-9) * step;
  vMax = Math.ceil(vMax / step - 1e-9) * step;
  const decimals = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0;
  const tickLabel = (v) => figNum(v, decimals) + (unit && unit.length <= 3 ? ' ' + unit : '');

  // Kategorienbeschriftungen: Platz abschätzen
  const maxCatW = Math.max(0, ...cats.map(c => figTextWidth(c, 12)));
  const valueLabelW = Math.max(figTextWidth(tickLabel(vMax), 12), figTextWidth(tickLabel(vMin), 12));

  if (horizontal) {
    const left = Math.min(220, maxCatW + 14);
    const top = y + 6;
    const right = FIG_W - 20;
    const rowH = Math.max(26, Math.min(44, 320 / n));
    const plotH = rowH * n;
    const bottom = top + plotH;
    const xOf = (v) => left + (v - vMin) / (vMax - vMin) * (right - left);
    for (let v = vMin; v <= vMax + step / 2; v += step) {
      svgEl('line', { x1: xOf(v), y1: top, x2: xOf(v), y2: bottom, class: 'fig-grid' }, svg);
      svgText(svg, xOf(v), bottom + 15, tickLabel(v), { anchor: 'middle', size: 11 });
    }
    svgEl('line', { x1: xOf(Math.max(vMin, 0)), y1: top, x2: xOf(Math.max(vMin, 0)), y2: bottom, class: 'fig-axis' }, svg);
    const g = svgEl('g', { class: dataCls }, svg);
    const bh = (rowH * 0.7) / series.length;
    cats.forEach((c, i) => {
      svgText(svg, left - 8, top + rowH * i + rowH / 2, c, { anchor: 'end', size: 12, valign: 'middle', maxWidth: left - 12 });
      series.forEach((s, si) => {
        const v = s.values[i];
        if (!Number.isFinite(v)) return;
        const x0 = xOf(Math.max(vMin, Math.min(0, v)));
        const x1 = xOf(Math.max(v, 0));
        const by = top + rowH * i + rowH * 0.15 + bh * si;
        svgEl('rect', { x: Math.min(x0, x1), y: by, width: Math.max(1, Math.abs(x1 - x0)), height: bh, class: `fig-bar fig-s${(si % 6) + 1}` }, g);
        if (spec.showValues) svgText(g, Math.max(x0, x1) + 4, by + bh / 2, figNum(v), { size: 11, valign: 'middle' });
      });
    });
    let h = bottom + 22;
    if (spec.yLabel || spec.xLabel) {
      svgText(svg, (left + right) / 2, h + 8, spec.yLabel || spec.xLabel, { anchor: 'middle', size: 12, cls: 'fig-axis-title' });
      h += 16;
    }
    return { height: h + 4 };
  }

  const rotateCats = n > 0 && maxCatW > (FIG_W - 80) / n - 6;
  const left = Math.max(36, valueLabelW + 14) + (spec.yLabel ? 18 : 0);
  const right = FIG_W - 12;
  const top = y + 8;
  const plotH = 230;
  const bottom = top + plotH;
  const yOf = (v) => bottom - (v - vMin) / (vMax - vMin) * plotH;
  const slot = (right - left) / n;

  for (let v = vMin; v <= vMax + step / 2; v += step) {
    svgEl('line', { x1: left, y1: yOf(v), x2: right, y2: yOf(v), class: 'fig-grid' }, svg);
    svgText(svg, left - 6, yOf(v) + 4, tickLabel(v), { anchor: 'end', size: 11 });
  }
  svgEl('line', { x1: left, y1: top - 4, x2: left, y2: bottom, class: 'fig-axis' }, svg);
  svgEl('line', { x1: left, y1: yOf(Math.max(vMin, Math.min(0, vMax))), x2: right, y2: yOf(Math.max(vMin, Math.min(0, vMax))), class: 'fig-axis' }, svg);
  if (spec.yLabel) {
    svgText(svg, 12, (top + bottom) / 2, spec.yLabel + (unit && unit.length > 3 ? ` (${unit})` : ''), { anchor: 'middle', size: 12, rotate: -90, cls: 'fig-axis-title' });
  }

  let catBottom = bottom + 16;
  cats.forEach((c, i) => {
    const cx = left + slot * (i + 0.5);
    if (rotateCats) {
      const t = svgText(svg, cx + 4, bottom + 10, c.length > 28 ? c.slice(0, 27) + '…' : c, { anchor: 'end', size: 11, rotate: -40 });
      catBottom = Math.max(catBottom, bottom + 14 + Math.min(figTextWidth(c, 11), 190) * 0.65);
    } else {
      const t = svgText(svg, cx, bottom + 15, c, { anchor: 'middle', size: 12, maxWidth: slot - 4 });
      catBottom = Math.max(catBottom, bottom + 6 + t.height);
    }
    svgEl('line', { x1: cx, y1: bottom, x2: cx, y2: bottom + 4, class: 'fig-axis' }, svg);
  });

  const g = svgEl('g', { class: dataCls }, svg);
  if (type === 'line') {
    series.forEach((s, si) => {
      const pts = [];
      s.values.forEach((v, i) => { if (Number.isFinite(v)) pts.push([left + slot * (i + 0.5), yOf(v)]); });
      svgEl('polyline', { points: pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' '), class: `fig-line fig-s${(si % 6) + 1}` }, g);
      pts.forEach(([px, py], k) => {
        svgEl('circle', { cx: px, cy: py, r: 3.2, class: `fig-dot fig-s${(si % 6) + 1}` }, g);
        if (spec.showValues) svgText(g, px, py - 7, figNum(s.values.filter(Number.isFinite)[k]), { anchor: 'middle', size: 11 });
      });
    });
  } else if (type === 'stacked') {
    const bw = Math.min(70, slot * 0.6);
    cats.forEach((_, i) => {
      let acc = 0;
      series.forEach((s, si) => {
        const v = s.values[i];
        if (!(v > 0)) return;
        const y1 = yOf(acc), y2 = yOf(acc + v);
        svgEl('rect', { x: left + slot * (i + 0.5) - bw / 2, y: y2, width: bw, height: Math.max(0.5, y1 - y2), class: `fig-bar fig-s${(si % 6) + 1}` }, g);
        if (spec.showValues && y1 - y2 > 14) svgText(g, left + slot * (i + 0.5), (y1 + y2) / 2, figNum(v), { anchor: 'middle', size: 11, valign: 'middle', cls: 'fig-on-bar' });
        acc += v;
      });
    });
  } else {
    const groupW = Math.min(slot * 0.75, 40 * series.length + 10);
    const bw = groupW / series.length;
    cats.forEach((_, i) => {
      series.forEach((s, si) => {
        const v = s.values[i];
        if (!Number.isFinite(v)) return;
        const x = left + slot * (i + 0.5) - groupW / 2 + bw * si;
        const y0 = yOf(Math.max(vMin, Math.min(0, vMax)));
        const y1 = yOf(v);
        svgEl('rect', { x: x + 1, y: Math.min(y0, y1), width: Math.max(1, bw - 2), height: Math.max(0.5, Math.abs(y0 - y1)), class: `fig-bar fig-s${(si % 6) + 1}` }, g);
        if (spec.showValues) svgText(g, x + bw / 2, (v >= 0 ? y1 - 5 : y1 + 13), figNum(v), { anchor: 'middle', size: 11 });
      });
    });
  }

  let h = catBottom + 4;
  if (spec.xLabel) {
    svgText(svg, (left + right) / 2, h + 12, spec.xLabel, { anchor: 'middle', size: 12, cls: 'fig-axis-title' });
    h += 18;
  }
  return { height: h + 4 };
}

function renderPie(svg, y, categories, s, unit, dataCls, spec) {
  const vals = s.values.map(v => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = vals.reduce((a, b) => a + b, 0);
  if (!(total > 0)) throw new Error('Kreisdiagramm ohne positive Werte');
  const r = 115;
  const cx = 200, cy = y + r + 14;
  const g = svgEl('g', { class: dataCls }, svg);
  if (dataCls) svgEl('circle', { cx, cy, r, class: 'fig-outline fig-stu' }, svg);
  let a0 = -Math.PI / 2;
  vals.forEach((v, i) => {
    if (!v) return;
    const a1 = a0 + (v / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
    const p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
    const d = vals.filter(Boolean).length === 1
      ? `M ${cx - r} ${cy} A ${r} ${r} 0 1 1 ${cx + r} ${cy} A ${r} ${r} 0 1 1 ${cx - r} ${cy} Z`
      : `M ${cx} ${cy} L ${p0[0].toFixed(1)} ${p0[1].toFixed(1)} A ${r} ${r} 0 ${large} 1 ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} Z`;
    svgEl('path', { d, class: `fig-bar fig-slice fig-s${(i % 6) + 1}` }, g);
    const am = (a0 + a1) / 2;
    const pct = v / total * 100;
    if (pct >= 4) {
      const txt = figNum(pct, pct < 10 ? 1 : 0) + ' %';
      const lx = cx + r * 0.66 * Math.cos(am), ly = cy + r * 0.66 * Math.sin(am);
      const tw = figTextWidth(txt, 12) + 8;
      svgEl('rect', { x: lx - tw / 2, y: ly - 9, width: tw, height: 18, rx: 4, class: 'fig-tag-bg' }, g);
      svgText(g, lx, ly, txt, { anchor: 'middle', size: 12, valign: 'middle', weight: 700 });
    }
    a0 = a1;
  });
  // Legende rechts
  let ly = y + 20;
  const lx = 360;
  vals.forEach((v, i) => {
    svgEl('rect', { x: lx, y: ly - 11, width: 14, height: 13, class: `fig-bar fig-s${(i % 6) + 1}` }, svg);
    const label = (categories[i] || '') + (spec.showValues ? `: ${figNum(s.values[i])}${unit ? ' ' + unit : ''}` : '');
    const t = svgText(svg, lx + 22, ly, label, { size: 12, maxWidth: FIG_W - lx - 30 });
    ly += Math.max(22, t.height + 8);
  });
  return { height: Math.max(cy + r + 14, ly) };
}

/* ---------- Renderer: Klimadiagramm (nach Walter/Lieth) ---------- */

const FIG_MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

function renderClimateFigure(spec, ctx) {
  const temp = figArr(spec.temperature || spec.temp).map(v => figToNumber(v));
  const prec = figArr(spec.precipitation || spec.precip).map(v => figToNumber(v));
  if (temp.length !== 12 || prec.length !== 12 || temp.some(v => !Number.isFinite(v)) || prec.some(v => !Number.isFinite(v))) {
    throw new Error('Klimadiagramm braucht je 12 Monatswerte für Temperatur und Niederschlag');
  }
  const svg = ctx.svg;
  const draws = !!spec.studentDraws;
  // 10 °C ≙ 20 mm, über 100 mm Niederschlag 1:10 gestaucht
  const pToT = (p) => (p <= 100 ? p / 2 : 50 + (p - 100) / 10);
  const tMin = Math.min(0, Math.floor(Math.min(...temp) / 10) * 10);
  const tTop = Math.max(40, Math.ceil(Math.max(...temp, ...prec.map(pToT)) / 10) * 10);
  const unitH = 4.2;                  // SVG-Einheiten pro °C
  const plotW = 300;
  const left = (FIG_W - plotW) / 2;
  const right = left + plotW;
  let y = 6;
  // Kopf
  const meanT = temp.reduce((a, b) => a + b, 0) / 12;
  const sumP = prec.reduce((a, b) => a + b, 0);
  const head = [figStr(spec.station), spec.elevation !== undefined && spec.elevation !== '' ? `${figNum(figToNumber(spec.elevation), 0)} m` : '', figStr(spec.location)].filter(Boolean).join(', ');
  if (head) { svgText(svg, FIG_W / 2, y + 14, head, { anchor: 'middle', weight: 700, size: 14, maxWidth: FIG_W - 40 }); y += 22; }
  if (!spec.hideTotals) {
    const g = svgEl('g', { class: draws ? 'fig-sol' : '' }, svg);
    svgText(g, left, y + 12, `Ø ${figNum(meanT, 1)} °C`, { size: 12, cls: 'fig-temp-text' });
    svgText(g, right, y + 12, `Σ ${figNum(sumP, 0)} mm`, { size: 12, anchor: 'end', cls: 'fig-prec-text' });
    y += 20;
  }
  const top = y + 8;
  const yOfT = (t) => top + (tTop - t) * unitH;
  const bottom = yOfT(tMin);
  const slot = plotW / 12;

  // Achsen und Hilfslinien
  for (let t = tMin; t <= tTop; t += 10) {
    svgEl('line', { x1: left, y1: yOfT(t), x2: right, y2: yOfT(t), class: t === 0 ? 'fig-axis' : 'fig-grid' }, svg);
    if (t <= 50) svgText(svg, left - 6, yOfT(t) + 4, figNum(t), { anchor: 'end', size: 11, cls: 'fig-temp-text' });
    const p = t <= 50 ? t * 2 : 100 + (t - 50) * 10;
    if (t >= 0) svgText(svg, right + 6, yOfT(t) + 4, figNum(p), { size: 11, cls: 'fig-prec-text' });
  }
  svgEl('line', { x1: left, y1: top - 6, x2: left, y2: bottom, class: 'fig-axis' }, svg);
  svgEl('line', { x1: right, y1: top - 6, x2: right, y2: bottom, class: 'fig-axis' }, svg);
  svgText(svg, left - 6, top - 12, '°C', { anchor: 'end', size: 11, weight: 700, cls: 'fig-temp-text' });
  svgText(svg, right + 6, top - 12, 'mm', { size: 11, weight: 700, cls: 'fig-prec-text' });
  FIG_MONTHS.forEach((m, i) => svgText(svg, left + slot * (i + 0.5), bottom + 14, m, { anchor: 'middle', size: 11 }));

  const g = svgEl('g', { class: draws ? 'fig-sol' : '' }, svg);
  prec.forEach((p, i) => {
    const y1 = yOfT(pToT(Math.max(0, p)));
    svgEl('rect', { x: left + slot * i + 2, y: y1, width: slot - 4, height: Math.max(0.5, yOfT(0) - y1), class: 'fig-prec' }, g);
  });
  const pts = temp.map((t, i) => [left + slot * (i + 0.5), yOfT(t)]);
  svgEl('polyline', { points: pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' '), class: 'fig-temp' }, g);
  pts.forEach(([x, yy]) => svgEl('circle', { cx: x, cy: yy, r: 2.6, class: 'fig-temp-dot' }, g));
  return { height: bottom + 24 };
}

/* ---------- Renderer: Zeitstrahl ---------- */

function figYearLabel(y, bcStyle) {
  if (!Number.isFinite(y)) return '';
  const r = Math.round(y);
  if (r < 0) return `${-r} v. Chr.`;
  if (bcStyle && r > 0 && r < 500) return `${r} n. Chr.`;
  return String(r);
}

function renderTimelineFigure(spec, ctx) {
  const events = figArr(spec.events).map(e => ({
    year: figToNumber(e?.year), label: figStr(e?.label), date: figStr(e?.dateLabel), blank: !!e?.blank, blankYear: !!e?.blankYear
  })).filter(e => Number.isFinite(e.year));
  const periods = figArr(spec.periods).map(p => ({
    from: figToNumber(p?.from), to: figToNumber(p?.to), label: figStr(p?.label), blank: !!p?.blank
  })).filter(p => Number.isFinite(p.from) && Number.isFinite(p.to) && p.to > p.from);
  const all = [...events.map(e => e.year), ...periods.flatMap(p => [p.from, p.to])];
  if (!all.length) throw new Error('Zeitstrahl ohne Ereignisse');
  let start = figToNumber(spec.start, Math.min(...all));
  let end = figToNumber(spec.end, Math.max(...all));
  if (end <= start) end = start + 1;
  const step = figToNumber(spec.step) > 0 ? figToNumber(spec.step) : figNiceStep(end - start, 8);
  start = Math.floor(start / step) * step;
  end = Math.ceil(end / step) * step;
  const bcStyle = start < 0;

  const svg = ctx.svg;
  const left = 24, right = FIG_W - 24;
  const xOf = (y) => left + (y - start) / (end - start) * (right - left);
  const labelW = Math.min(150, Math.max(90, (right - left) / Math.max(3, events.length / 2)));
  const size = 12;

  // Ereignisse auf Ebenen verteilen (abwechselnd oben/unten, ohne Überlappung)
  const sorted = events.slice().sort((a, b) => a.year - b.year);
  const levelsEnd = { up: [], down: [] };
  const placed = sorted.map((e, i) => {
    const x = xOf(e.year);
    const prefer = i % 2 === 0 ? ['up', 'down'] : ['down', 'up'];
    for (let lvl = 0; lvl < 6; lvl++) {
      for (const side of prefer) {
        const lastEnd = levelsEnd[side][lvl] ?? -Infinity;
        if (x - labelW / 2 > lastEnd + 6) {
          levelsEnd[side][lvl] = x + labelW / 2;
          return { ...e, x, side, lvl };
        }
      }
    }
    return { ...e, x, side: prefer[0], lvl: 5 };
  });
  const textLines = (e) => figWrap(e.label, labelW - 4, size).length + 1;
  const boxH = (e) => textLines(e) * size * 1.2 + 6;
  const levelH = Math.max(46, ...placed.map(boxH)) + 8;
  const upLevels = Math.max(0, ...placed.filter(p => p.side === 'up').map(p => p.lvl + 1));
  const downLevels = Math.max(0, ...placed.filter(p => p.side === 'down').map(p => p.lvl + 1));

  // Zeiträume als Balken direkt über dem Strahl
  const periodRows = [];
  const periodPlaced = periods.map(p => {
    let row = periodRows.findIndex(endX => xOf(p.from) > endX + 2);
    if (row === -1) { row = periodRows.length; periodRows.push(-Infinity); }
    periodRows[row] = xOf(p.to);
    return { ...p, row };
  });
  const periodH = 22;
  const axisY = 10 + upLevels * levelH + periodRows.length * (periodH + 3) + 12;

  periodPlaced.forEach(p => {
    const x1 = xOf(p.from), x2 = xOf(p.to);
    const y1 = axisY - 8 - (p.row + 1) * (periodH + 3);
    svgEl('rect', { x: x1, y: y1, width: Math.max(2, x2 - x1), height: periodH, rx: 4, class: 'fig-period' }, svg);
    const label = figTextWidth(p.label, 11) > x2 - x1 - 6 ? figWrap(p.label, x2 - x1 - 6, 11)[0] : p.label;
    svgLabel(svg, (x1 + x2) / 2, y1 + periodH / 2, label, { anchor: 'middle', size: 11, valign: 'middle', blank: p.blank, maxWidth: Math.max(60, x2 - x1 - 6) });
  });

  // Strahl mit Pfeil und Skala
  svgEl('line', { x1: left - 10, y1: axisY, x2: right + 12, y2: axisY, class: 'fig-axis fig-axis-strong' }, svg);
  svgArrowHead(svg, right + 18, axisY, 0, 10);
  const nTicks = Math.round((end - start) / step);
  const labelEvery = Math.ceil((figTextWidth(figYearLabel(end, bcStyle), 11) + 10) / ((right - left) / nTicks));
  for (let k = 0; k <= nTicks; k++) {
    const yv = start + k * step;
    const x = xOf(yv);
    svgEl('line', { x1: x, y1: axisY - 5, x2: x, y2: axisY + 5, class: 'fig-axis' }, svg);
    if (k % labelEvery === 0) svgText(svg, x, axisY + 18, figYearLabel(yv, bcStyle), { anchor: 'middle', size: 11, cls: 'fig-muted' });
  }
  if (start < 0 && end > 0) {
    svgText(svg, xOf(0), axisY - 9, 'Chr. Geb.', { anchor: 'middle', size: 10, cls: 'fig-muted' });
  }

  placed.forEach(e => {
    const dir = e.side === 'up' ? -1 : 1;
    const baseOffset = e.side === 'up' ? 14 + periodRows.length * (periodH + 3) : 30;
    const yBoxEdge = axisY + dir * (baseOffset + e.lvl * levelH);
    const h = boxH(e);
    const boxTop = e.side === 'up' ? yBoxEdge - h : yBoxEdge;
    svgEl('line', { x1: e.x, y1: axisY, x2: e.x, y2: yBoxEdge, class: 'fig-leader' }, svg);
    svgEl('circle', { cx: e.x, cy: axisY, r: 4, class: 'fig-event-dot' }, svg);
    const bx = Math.max(2, Math.min(FIG_W - labelW - 2, e.x - labelW / 2));
    svgEl('rect', { x: bx, y: boxTop, width: labelW, height: h, rx: 4, class: 'fig-event-box' }, svg);
    const yearText = e.date || figYearLabel(e.year, bcStyle);
    svgLabel(svg, bx + labelW / 2, boxTop + size + 2, yearText, { anchor: 'middle', size: 11, weight: 700, blank: e.blankYear, maxWidth: labelW - 8 });
    svgLabel(svg, bx + labelW / 2, boxTop + size * 2.2 + 3, e.label, { anchor: 'middle', size, maxWidth: labelW - 6, blank: e.blank });
  });

  const height = axisY + 24 + downLevels * levelH + (downLevels ? 10 : 0);
  return { height };
}

/* ---------- Renderer: Schaubild / Flussdiagramm / Kreislauf / Mindmap ---------- */

function renderDiagramFigure(spec, ctx) {
  const layout = ['top-down', 'left-right', 'cycle', 'mindmap'].includes(spec.layout) ? spec.layout : 'top-down';
  const nodes = figArr(spec.nodes).map((n, i) => ({
    id: figStr(n?.id || 'n' + i), label: figStr(n?.label), blank: !!n?.blank,
    shape: ['box', 'round', 'ellipse', 'plain'].includes(n?.shape) ? n.shape : 'box',
    emphasis: !!n?.emphasis, group: figStr(n?.group)
  }));
  if (!nodes.length) throw new Error('Schaubild ohne Elemente');
  const byId = new Map(nodes.map(n => [n.id, n]));
  const groupIdx = new Map();
  nodes.forEach(n => { if (n.group && !groupIdx.has(n.group)) groupIdx.set(n.group, (groupIdx.size % 5) + 1); });
  let edges = figArr(spec.edges).map(e => ({
    from: figStr(e?.from), to: figStr(e?.to), label: figStr(e?.label), blank: !!e?.blankLabel,
    both: !!e?.bidirectional, dashed: !!e?.dashed
  })).filter(e => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  if (layout === 'cycle' && !edges.length) {
    edges = nodes.map((n, i) => ({ from: n.id, to: nodes[(i + 1) % nodes.length].id, label: '' }));
  }
  const svg = ctx.svg;
  const size = FIG_FONT;
  const pad = 9;

  const measure = (n, maxW) => {
    const lines = figWrap(n.label, maxW - pad * 2, size);
    const longestWord = Math.max(0, ...String(n.label).split(/\s+/).map(wd => figTextWidth(wd, size)));
    const w = Math.max(Math.min(maxW, Math.max(70, ...lines.map(l => figTextWidth(l, size))) + pad * 2 + (n.blank ? 20 : 0)), longestWord + pad * 2);
    const h = lines.length * size * 1.2 + pad * 2;
    return { w, h: Math.max(32, h) };
  };

  let pos = new Map();
  let height = 0;

  if (layout === 'top-down' || layout === 'left-right') {
    // Ränge: längster Weg ohne Rückkanten
    const out = new Map(nodes.map(n => [n.id, []]));
    edges.forEach(e => out.get(e.from).push(e.to));
    const state = new Map();
    const back = new Set();
    const dfs = (id) => {
      state.set(id, 1);
      out.get(id).forEach(to => {
        if (state.get(to) === 1) back.add(id + '>' + to);
        else if (!state.get(to)) dfs(to);
      });
      state.set(id, 2);
    };
    nodes.forEach(n => { if (!state.get(n.id)) dfs(n.id); });
    const rank = new Map(nodes.map(n => [n.id, 0]));
    for (let iter = 0; iter < nodes.length; iter++) {
      let changed = false;
      edges.forEach(e => {
        if (back.has(e.from + '>' + e.to)) return;
        if (rank.get(e.to) < rank.get(e.from) + 1) { rank.set(e.to, rank.get(e.from) + 1); changed = true; }
      });
      if (!changed) break;
    }
    // explizite Ebenen (z. B. Gewaltenteilung nebeneinander) haben Vorrang
    figArr(spec.nodes).forEach((n, i) => {
      const lv = figToNumber(n?.level);
      if (Number.isFinite(lv) && lv >= 0) rank.set(nodes[i].id, Math.round(lv));
    });
    const maxRank = Math.max(...rank.values());
    const rows = Array.from({ length: maxRank + 1 }, () => []);
    nodes.forEach(n => rows[rank.get(n.id)].push(n));
    // Reihenfolge: Schwerpunkt der Vorgänger (2 Durchläufe)
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 1; r < rows.length; r++) {
        const prevIdx = new Map(rows[r - 1].map((n, i) => [n.id, i]));
        const bc = (n) => {
          const ps = edges.filter(e => e.to === n.id && prevIdx.has(e.from)).map(e => prevIdx.get(e.from));
          return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Infinity;
        };
        rows[r] = rows[r].map((n, i) => ({ n, k: bc(n), i })).sort((a, b) => (a.k - b.k) || (a.i - b.i)).map(o => o.n);
      }
    }
    if (layout === 'top-down') {
      const maxPerRow = Math.max(...rows.map(r => r.length));
      const maxW = Math.min(230, (FIG_W - 10) / maxPerRow - 18);
      const gapY = edges.some(e => e.label) ? 50 : 34;
      let y = 4;
      rows.forEach(row => {
        const ms = row.map(n => measure(n, maxW));
        const ids = new Set(row.map(n => n.id));
        const inRowLabelW = Math.max(0, ...edges.filter(e => e.label && ids.has(e.from) && ids.has(e.to))
          .map(e => Math.min(130, figTextWidth(e.label, 11)) + 24 + (e.blank ? 20 : 0)));
        // Bei Platzmangel die Kästen schmaler machen
        let totalW = ms.reduce((a, m) => a + m.w, 0);
        const needGap = Math.max(24, inRowLabelW);
        const avail = FIG_W - 8 - needGap * (row.length - 1);
        if (totalW > avail && row.length > 1) {
          const f = avail / totalW;
          row.forEach((n, i) => { const m2 = measure(n, Math.max(70, ms[i].w * f)); ms[i] = m2; });
          totalW = ms.reduce((a, m) => a + m.w, 0);
        }
        const rowH = Math.max(...ms.map(m => m.h));
        const gap = Math.max(needGap, Math.min(60, (FIG_W - totalW) / (row.length + 1)));
        let x = (FIG_W - totalW - gap * (row.length - 1)) / 2;
        row.forEach((n, i) => {
          pos.set(n.id, { cx: x + ms[i].w / 2, cy: y + rowH / 2, w: ms[i].w, h: ms[i].h });
          x += ms[i].w + gap;
        });
        y += rowH + gapY;
      });
      height = y - gapY + 6;
    } else {
      const cols = rows.length;
      const colW = (FIG_W - 10) / cols;
      const maxW = Math.min(200, colW - (edges.some(e => e.label) ? 50 : 30));
      const allMs = rows.map(row => row.map(n => measure(n, maxW)));
      const colH = allMs.map(ms => ms.reduce((a, m) => a + m.h, 0) + (ms.length - 1) * 18);
      const totalH = Math.max(...colH);
      rows.forEach((row, c) => {
        let y = 4 + (totalH - colH[c]) / 2;
        row.forEach((n, i) => {
          const m = allMs[c][i];
          pos.set(n.id, { cx: 5 + colW * (c + 0.5), cy: y + m.h / 2, w: m.w, h: m.h });
          y += m.h + 18;
        });
      });
      height = totalH + 10;
    }
  } else if (layout === 'cycle') {
    const n = nodes.length;
    const maxW = n > 6 ? 130 : 160;
    const ms = nodes.map(nd => measure(nd, maxW));
    const maxH = Math.max(...ms.map(m => m.h));
    const rx = Math.min(FIG_W / 2 - maxW / 2 - 8, 120 + n * 18);
    const ry = Math.max(70, Math.min(150, 40 + n * 20));
    const cx = FIG_W / 2, cy = ry + maxH / 2 + 6;
    nodes.forEach((nd, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      pos.set(nd.id, { cx: cx + rx * Math.cos(a), cy: cy + ry * Math.sin(a), w: ms[i].w, h: ms[i].h });
    });
    if (spec.centerLabel) {
      svgText(svg, cx, cy, spec.centerLabel, { anchor: 'middle', valign: 'middle', weight: 700, size: 14, maxWidth: rx });
    }
    height = cy + ry + maxH / 2 + 8;
  } else {
    // Mindmap: Zentrum = Knoten mit "center" oder der erste
    const centerIdx = Math.max(0, figArr(spec.nodes).findIndex(n => n?.center));
    const center = nodes[centerIdx];
    const adj = new Map(nodes.map(n => [n.id, new Set()]));
    edges.forEach(e => { adj.get(e.from).add(e.to); adj.get(e.to).add(e.from); });
    const level = new Map([[center.id, 0]]);
    const parent = new Map();
    const queue = [center.id];
    while (queue.length) {
      const id = queue.shift();
      adj.get(id).forEach(o => { if (!level.has(o)) { level.set(o, level.get(id) + 1); parent.set(o, id); queue.push(o); } });
    }
    nodes.forEach(n => { if (!level.has(n.id)) { level.set(n.id, 1); parent.set(n.id, center.id); edges.push({ from: center.id, to: n.id, label: '' }); } });
    const first = nodes.filter(n => level.get(n.id) === 1);
    const childrenOf = (id) => nodes.filter(n => parent.get(n.id) === id);
    const hasSecond = nodes.some(n => level.get(n.id) >= 2);
    const cx = FIG_W / 2;
    const r1x = hasSecond ? 180 : 230, r1y = hasSecond ? 95 : 120;
    const r2x = 300, r2y = 165;
    const cy = (hasSecond ? r2y : r1y) + 30;
    const cm = measure(center, 190);
    pos.set(center.id, { cx, cy, w: cm.w, h: cm.h });
    const weights = first.map(n => Math.max(1, childrenOf(n.id).length));
    const wSum = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    first.forEach((n, i) => {
      const span = (weights[i] / wSum) * Math.PI * 2;
      const a = -Math.PI / 2 + acc + span / 2;
      const m = measure(n, 150);
      pos.set(n.id, { cx: cx + r1x * Math.cos(a), cy: cy + r1y * Math.sin(a), w: m.w, h: m.h });
      const kids = childrenOf(n.id);
      kids.forEach((k, j) => {
        const ka = a - span / 2 + span * ((j + 0.5) / kids.length);
        const km = measure(k, 120);
        pos.set(k.id, { cx: Math.max(km.w / 2 + 2, Math.min(FIG_W - km.w / 2 - 2, cx + r2x * Math.cos(ka))), cy: cy + r2y * Math.sin(ka), w: km.w, h: km.h });
      });
      acc += span;
    });
    nodes.forEach(n => { if (!pos.has(n.id)) { const m = measure(n, 120); pos.set(n.id, { cx, cy: cy + 200, w: m.w, h: m.h }); } });
    resolveBoxOverlaps([...pos.entries()].filter(([id]) => id !== center.id).map(([, p]) => p), pos.get(center.id));
    let minY = Infinity, maxY = -Infinity;
    pos.forEach(p => { minY = Math.min(minY, p.cy - p.h / 2); maxY = Math.max(maxY, p.cy + p.h / 2); });
    const shift = 4 - minY;
    pos.forEach(p => { p.cy += shift; });
    height = maxY - minY + 10;
  }

  // Randpunkt eines Knotens in Richtung (dx, dy)
  const boundary = (p, dx, dy, shape) => {
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    if (shape === 'ellipse') {
      const a = p.w / 2, b = p.h / 2;
      const t = 1 / Math.sqrt((ux * ux) / (a * a) + (uy * uy) / (b * b));
      return [p.cx + ux * t, p.cy + uy * t];
    }
    const tx = Math.abs(ux) > 1e-6 ? (p.w / 2) / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-6 ? (p.h / 2) / Math.abs(uy) : Infinity;
    const t = Math.min(tx, ty);
    return [p.cx + ux * t, p.cy + uy * t];
  };

  const edgeLayer = svgEl('g', {}, svg);
  const nodeLayer = svgEl('g', {}, svg);
  const labelLayer = svgEl('g', {}, svg);
  const arrows = layout !== 'mindmap' && spec.arrows !== false;

  edges.forEach(e => {
    const a = pos.get(e.from), b = pos.get(e.to);
    const na = byId.get(e.from), nb = byId.get(e.to);
    let [x1, y1] = boundary(a, b.cx - a.cx, b.cy - a.cy, na.shape);
    let [x2, y2] = boundary(b, a.cx - b.cx, a.cy - b.cy, nb.shape);
    // gerade Linien in Ebenen-Layouts, wenn sie fast senkrecht/waagrecht wären
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const gap = arrows ? 3 : 0;
    x2 -= Math.cos(ang) * gap; y2 -= Math.sin(ang) * gap;
    if (e.both) { x1 += Math.cos(ang) * gap; y1 += Math.sin(ang) * gap; }
    svgEl('line', { x1, y1, x2, y2, class: 'fig-edge' + (e.dashed ? ' fig-dashed' : '') }, edgeLayer);
    if (arrows) {
      svgArrowHead(edgeLayer, x2, y2, ang, 9);
      if (e.both) svgArrowHead(edgeLayer, x1, y1, ang + Math.PI, 9);
    }
    if (e.label) {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const lines = figWrap(e.label, 130, 11);
      const w = Math.max(...lines.map(l => figTextWidth(l, 11))) + 8 + (e.blank ? 20 : 0);
      const h = lines.length * 13.2 + 4;
      svgEl('rect', { x: mx - w / 2, y: my - h / 2, width: w, height: h, rx: 3, class: 'fig-edge-label-bg' }, labelLayer);
      svgLabel(labelLayer, mx, my, e.label, { anchor: 'middle', valign: 'middle', size: 11, maxWidth: 130, cls: 'fig-muted', blank: e.blank });
    }
  });

  nodes.forEach(n => {
    const p = pos.get(n.id);
    if (!p) return;
    const cls = `fig-node${n.emphasis ? ' fig-node-em' : ''}${n.group ? ' fig-g' + groupIdx.get(n.group) : ''}`;
    if (n.shape === 'ellipse') {
      svgEl('ellipse', { cx: p.cx, cy: p.cy, rx: p.w / 2, ry: p.h / 2, class: cls }, nodeLayer);
    } else if (n.shape !== 'plain') {
      svgEl('rect', { x: p.cx - p.w / 2, y: p.cy - p.h / 2, width: p.w, height: p.h, rx: n.shape === 'round' ? Math.min(16, p.h / 2) : 4, class: cls }, nodeLayer);
    }
    svgLabel(nodeLayer, p.cx, p.cy, n.label, { anchor: 'middle', valign: 'middle', size, maxWidth: p.w - pad * 2 + (n.blank ? 0 : 0), weight: n.emphasis ? 700 : undefined, blank: n.blank });
  });

  return { height: Math.max(40, height) };
}

/* Schiebt sich überlappende Kästen auseinander (fixed bleibt stehen) */
function resolveBoxOverlaps(boxes, fixed, margin = 10) {
  const all = fixed ? [fixed, ...boxes] : boxes;
  for (let iter = 0; iter < 60; iter++) {
    let moved = false;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        const ox = (a.w + b.w) / 2 + margin - Math.abs(a.cx - b.cx);
        const oy = (a.h + b.h) / 2 + margin - Math.abs(a.cy - b.cy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const aFixed = a === fixed;
        // entlang der kleineren Überlappung schieben
        if (oy < ox) {
          const d = (b.cy >= a.cy ? 1 : -1) * oy;
          if (aFixed) b.cy += d; else { a.cy -= d / 2; b.cy += d / 2; }
        } else {
          const d = (b.cx >= a.cx ? 1 : -1) * ox;
          if (aFixed) b.cx += d; else { a.cx -= d / 2; b.cx += d / 2; }
        }
      }
    }
    all.forEach(p => { p.cx = Math.max(p.w / 2 + 2, Math.min(FIG_W - p.w / 2 - 2, p.cx)); });
    if (!moved) break;
  }
}

/* ---------- Renderer: Koordinatensystem ---------- */

function renderCoordinatesFigure(spec, ctx) {
  let xMin = figToNumber(spec.xMin, -5), xMax = figToNumber(spec.xMax, 5);
  let yMin = figToNumber(spec.yMin, -5), yMax = figToNumber(spec.yMax, 5);
  if (xMax <= xMin) xMax = xMin + 10;
  if (yMax <= yMin) yMax = yMin + 10;
  const xStep = figToNumber(spec.xStep) > 0 ? figToNumber(spec.xStep) : figNiceStep(xMax - xMin, 10);
  const yStep = figToNumber(spec.yStep) > 0 ? figToNumber(spec.yStep) : figNiceStep(yMax - yMin, 10);
  const svg = ctx.svg;
  const maxH = ctx.maxHeightUnits - 30;
  const padL = 34, padR = 28, padT = 18, padB = 30;
  const availW = FIG_W - padL - padR;
  let sx = availW / (xMax - xMin);
  let sy = maxH / (yMax - yMin);
  const equal = spec.equalScale !== false && Math.max(sx, sy) / Math.min(sx, sy) < 4;
  if (equal) { sx = sy = Math.min(sx, sy); }
  const plotW = sx * (xMax - xMin), plotH = sy * (yMax - yMin);
  const left = padL + (availW - plotW) / 2;
  const top = padT;
  const X = (x) => left + (x - xMin) * sx;
  const Y = (y) => top + (yMax - y) * sy;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // Kästchenraster
  if (spec.grid !== false) {
    const fine = spec.paper === 'karo';
    const gx = fine ? xStep / 2 : xStep, gy = fine ? yStep / 2 : yStep;
    for (let x = Math.ceil(xMin / gx) * gx; x <= xMax + 1e-9; x += gx) {
      svgEl('line', { x1: X(x), y1: top, x2: X(x), y2: top + plotH, class: 'fig-grid' }, svg);
    }
    for (let y = Math.ceil(yMin / gy) * gy; y <= yMax + 1e-9; y += gy) {
      svgEl('line', { x1: left, y1: Y(y), x2: left + plotW, y2: Y(y), class: 'fig-grid' }, svg);
    }
  }
  // Achsen (bei 0 oder am Rand)
  const ax = clamp(0, yMin, yMax), ay = clamp(0, xMin, xMax);
  svgEl('line', { x1: left - 6, y1: Y(ax), x2: left + plotW + 10, y2: Y(ax), class: 'fig-axis fig-axis-strong' }, svg);
  svgArrowHead(svg, left + plotW + 16, Y(ax), 0, 9);
  svgEl('line', { x1: X(ay), y1: top + plotH + 6, x2: X(ay), y2: top - 8, class: 'fig-axis fig-axis-strong' }, svg);
  svgArrowHead(svg, X(ay), top - 14, -Math.PI / 2, 9);
  svgText(svg, left + plotW + 16, Y(ax) + 18, figStr(spec.xLabel || 'x'), { anchor: 'end', size: 12, weight: 700, cls: 'fig-axis-title' });
  svgText(svg, X(ay) + 10, top - 6, figStr(spec.yLabel || 'y'), { size: 12, weight: 700, cls: 'fig-axis-title' });

  const xEvery = Math.max(1, Math.ceil(24 / (xStep * sx)));
  const yEvery = Math.max(1, Math.ceil(16 / (yStep * sy)));
  let k = 0;
  for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax + 1e-9; x += xStep, k++) {
    if (Math.abs(x) < 1e-9) continue;
    svgEl('line', { x1: X(x), y1: Y(ax) - 3, x2: X(x), y2: Y(ax) + 3, class: 'fig-axis' }, svg);
    if (Math.round(x / xStep) % xEvery === 0) svgText(svg, X(x), Y(ax) + 15, figNum(x), { anchor: 'middle', size: 11 });
  }
  for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + 1e-9; y += yStep) {
    if (Math.abs(y) < 1e-9) continue;
    svgEl('line', { x1: X(ay) - 3, y1: Y(y), x2: X(ay) + 3, y2: Y(y), class: 'fig-axis' }, svg);
    if (Math.round(y / yStep) % yEvery === 0) svgText(svg, X(ay) - 6, Y(y) + 4, figNum(y), { anchor: 'end', size: 11 });
  }
  if (xMin <= 0 && xMax >= 0 && yMin <= 0 && yMax >= 0) svgText(svg, X(0) - 5, Y(0) + 14, '0', { anchor: 'end', size: 11 });

  // Zeichenbereich begrenzen (ohne clipPath-IDs: Kurven werden selbst abgeschnitten)
  const inside = (x, y) => x >= xMin - 1e-9 && x <= xMax + 1e-9 && y >= yMin - 1e-9 && y <= yMax + 1e-9;

  figArr(spec.functions).forEach((f, fi) => {
    let fn;
    try { fn = compileMathExpr(f?.expr); } catch (e) { throw new Error(`Funktion ${fi + 1}: ${e.message}`); }
    const g = svgEl('g', { class: f?.solution ? 'fig-sol' : '' }, svg);
    const samples = 700;
    let d = '';
    let pen = false;
    let lastY = NaN;
    let labelPt = null;
    const rng = yMax - yMin;
    for (let i = 0; i <= samples; i++) {
      const x = xMin + (xMax - xMin) * (i / samples);
      let y;
      try { y = fn(x); } catch (e) { y = NaN; }
      const ok = Number.isFinite(y) && y >= yMin - rng * 0.02 && y <= yMax + rng * 0.02 && !(pen && Math.abs(y - lastY) > rng * 0.5);
      if (ok) {
        const py = Y(clamp(y, yMin, yMax));
        d += (pen ? ' L ' : ' M ') + X(x).toFixed(1) + ' ' + py.toFixed(1);
        pen = true;
        if (inside(x, y)) labelPt = [x, y];
      } else {
        pen = false;
      }
      lastY = y;
    }
    if (!d) return;
    const cls = `fig-plot fig-s${(fi % 6) + 1}`;
    svgEl('path', { d: d.trim(), class: cls }, g);
    if (f?.label && labelPt) {
      const lx = X(labelPt[0]), ly = Y(labelPt[1]);
      const anchor = lx > left + plotW - 40 ? 'end' : 'start';
      svgText(g, lx + (anchor === 'end' ? -6 : 6), Math.max(top + 12, ly - 6), f.label, { size: 12, anchor, weight: 700, cls: `fig-plot-label fig-s${(fi % 6) + 1}` });
    }
  });

  figArr(spec.polygons).forEach(p => {
    const pts = figArr(p?.points).map(q => [figToNumber(q?.[0] ?? q?.x), figToNumber(q?.[1] ?? q?.y)]).filter(q => q.every(Number.isFinite));
    if (pts.length < 2) return;
    const g = svgEl('g', { class: p?.solution ? 'fig-sol' : '' }, svg);
    svgEl(p?.closed === false ? 'polyline' : 'polygon', { points: pts.map(q => `${X(q[0]).toFixed(1)},${Y(q[1]).toFixed(1)}`).join(' '), class: 'fig-shape' }, g);
    if (p?.label) {
      const c = pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
      svgText(g, X(c[0]), Y(c[1]) + 4, p.label, { anchor: 'middle', size: 12, weight: 700 });
    }
  });

  figArr(spec.segments).forEach(s => {
    const a = figArr(s?.from), b = figArr(s?.to);
    const x1 = figToNumber(a[0]), y1 = figToNumber(a[1]), x2 = figToNumber(b[0]), y2 = figToNumber(b[1]);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return;
    const g = svgEl('g', { class: s?.solution ? 'fig-sol' : '' }, svg);
    svgEl('line', { x1: X(x1), y1: Y(y1), x2: X(x2), y2: Y(y2), class: 'fig-shape' + (s?.dashed ? ' fig-dashed' : '') }, g);
    if (s?.arrow) svgArrowHead(g, X(x2), Y(y2), Math.atan2(Y(y2) - Y(y1), X(x2) - X(x1)), 9);
    if (s?.label) svgText(g, (X(x1) + X(x2)) / 2 + 6, (Y(y1) + Y(y2)) / 2 - 6, s.label, { size: 12 });
  });

  figArr(spec.points).forEach(p => {
    const x = figToNumber(p?.x), y = figToNumber(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !inside(x, y)) return;
    const g = svgEl('g', { class: p?.solution ? 'fig-sol' : '' }, svg);
    const px = X(x), py = Y(y);
    svgEl('line', { x1: px - 4, y1: py - 4, x2: px + 4, y2: py + 4, class: 'fig-point' }, g);
    svgEl('line', { x1: px - 4, y1: py + 4, x2: px + 4, y2: py - 4, class: 'fig-point' }, g);
    if (p?.label) {
      const text = p.showCoords ? `${p.label}(${figNum(x)} | ${figNum(y)})` : figStr(p.label);
      svgText(g, px + 7, py - 7, text, { size: 12, weight: 700 });
    }
  });

  return { height: top + plotH + padB, width: FIG_W };
}

/* ---------- Renderer: Zahlenstrahl ---------- */

function renderNumberLineFigure(spec, ctx) {
  let min = figToNumber(spec.min, 0), max = figToNumber(spec.max, 10);
  if (max <= min) max = min + 10;
  const step = figToNumber(spec.step) > 0 ? figToNumber(spec.step) : figNiceStep(max - min, 10);
  const sub = figToNumber(spec.subStep) > 0 ? figToNumber(spec.subStep) : 0;
  const svg = ctx.svg;
  const left = 24, right = FIG_W - 30;
  const axisY = 44;
  const X = (v) => left + (v - min) / (max - min) * (right - left);
  svgEl('line', { x1: left - 10, y1: axisY, x2: right + 12, y2: axisY, class: 'fig-axis fig-axis-strong' }, svg);
  svgArrowHead(svg, right + 18, axisY, 0, 10);
  if (sub) {
    for (let v = min; v <= max + 1e-9; v += sub) svgEl('line', { x1: X(v), y1: axisY - 4, x2: X(v), y2: axisY + 4, class: 'fig-axis' }, svg);
  }
  const decimals = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
  const labelEvery = Math.max(1, Math.ceil((figTextWidth(figNum(max, decimals), 11) + 8) / (X(min + step) - X(min))));
  let k = 0;
  for (let v = min; v <= max + 1e-9; v += step, k++) {
    svgEl('line', { x1: X(v), y1: axisY - 8, x2: X(v), y2: axisY + 8, class: 'fig-axis' }, svg);
    if (spec.hideNumbers !== true && k % labelEvery === 0) svgText(svg, X(v), axisY + 24, figNum(v, decimals), { anchor: 'middle', size: 12 });
  }
  figArr(spec.marks).forEach((m, i) => {
    const v = figToNumber(m?.value);
    if (!Number.isFinite(v) || v < min || v > max) return;
    const x = X(v);
    const g = svgEl('g', { class: m?.solution ? 'fig-sol' : '' }, svg);
    svgArrowHead(g, x, axisY - 10, Math.PI / 2, 9, 'fig-mark');
    svgEl('line', { x1: x, y1: axisY - 26, x2: x, y2: axisY - 12, class: 'fig-mark-line' }, g);
    if (m?.label) svgLabel(g, x, axisY - 30, m.label, { anchor: 'middle', size: 12, weight: 700, blank: !!m?.blank, maxWidth: 110 });
  });
  return { height: axisY + 34 };
}

/* ---------- Register ---------- */

const FIGURE_KINDS = {
  chart: { label: 'Diagramm', render: renderChartFigure },
  climate: { label: 'Klimadiagramm', render: renderClimateFigure },
  timeline: { label: 'Zeitstrahl', render: renderTimelineFigure },
  diagram: { label: 'Schaubild', render: renderDiagramFigure },
  coordinates: { label: 'Koordinatensystem', render: renderCoordinatesFigure },
  numberline: { label: 'Zahlenstrahl', render: renderNumberLineFigure }
};

/* Beschreibung für den KI-Prompt (ein Ort, damit Renderer und Prompt zusammenpassen) */
const FIGURE_PROMPT_PARTS = [`GRAFIKEN (Feld "figure", optional pro Aufgabe)
- Setze eine Grafik, wenn sie das Verstehen oder Bearbeiten wirklich unterstützt (z. B. Funktionsgraph, Diagramm zum Auswerten, Zeitstrahl, Schaubild zu einem politischen System, Kreislauf in Bio/Chemie, Klimadiagramm). Nicht als Dekoration. Typisch: 1–3 Grafiken pro Blatt, höchstens eine pro Aufgabe.
- Die App zeichnet die Grafik selbst. Du lieferst nur Daten: figure.kind, figure.size ("small" | "medium" | "large"), figure.caption (kurze Bildunterschrift, darf leer sein) und figure.specJson (die Daten als JSON-Text).
- Beschriftungen, die Schülerinnen und Schüler selbst ergänzen sollen, markierst du mit "blank": true (bzw. "blankYear"/"blankLabel"). Sie erscheinen im Schülerblatt als Lücke und in der Lösung ausgefüllt. Elemente, die nur in die Lösung gehören (z. B. ein zu zeichnender Graph), markierst du mit "solution": true.
- Reale Daten (Wahlergebnisse, Klimawerte, Bevölkerungszahlen, Jahreszahlen) müssen stimmen. Bist du unsicher, verwende runde, plausible Beispielwerte und schreib in caption "fiktive Beispieldaten".
- Text in Grafiken kurz halten (Knoten/Ereignisse höchstens ca. 6 Wörter).

kind "chart" (Balken-, Säulen-, Linien-, Kreisdiagramm):
{"type":"bar"|"hbar"|"line"|"pie"|"stacked","title":"…","categories":["…"],"series":[{"name":"…","values":[Zahlen]}],"unit":"%","xLabel":"…","yLabel":"…","showValues":true|false,"studentDraws":true|false}
  hbar = waagerechte Balken (gut bei langen Kategorienamen). studentDraws = nur leeres Achsenkreuz drucken, Daten erscheinen in der Lösung.
kind "climate" (Klimadiagramm): {"station":"…","elevation":Zahl,"location":"z. B. Deutschland, 52° N","temperature":[12 Monatswerte °C],"precipitation":[12 Monatswerte mm],"studentDraws":false,"hideTotals":false}
kind "timeline" (Zeitstrahl; Jahre als Zahlen, v. Chr. negativ): {"start":Jahr,"end":Jahr,"step":Zahl optional,"events":[{"year":Zahl,"label":"…","dateLabel":"optional, z. B. 9. Nov. 1989","blank":false,"blankYear":false}],"periods":[{"from":Jahr,"to":Jahr,"label":"…","blank":false}]}
kind "diagram" (Schaubild, Ablauf, Kreislauf, Mindmap, Verfassungsschema): {"layout":"top-down"|"left-right"|"cycle"|"mindmap","nodes":[{"id":"a","label":"…","shape":"box"|"round"|"ellipse"|"plain","emphasis":false,"blank":false,"level":Zahl optional,"group":"optional","center":true nur Mindmap-Mitte}],"edges":[{"from":"a","to":"b","label":"optional","blankLabel":false,"bidirectional":false,"dashed":false}],"centerLabel":"optional, nur cycle"}
  top-down für Hierarchien/Verfassungsorgane (mit "level" legst du Ebenen fest, 0 = oben), left-right für Abläufe, cycle für Kreisläufe, mindmap für Begriffsnetze. Gleiche "group" = gleiche Füllung.
kind "coordinates" (Koordinatensystem, Funktionsgraphen, Geometrie im Gitter): {"xMin":Zahl,"xMax":Zahl,"yMin":Zahl,"yMax":Zahl,"xStep":1,"yStep":1,"xLabel":"x","yLabel":"y","grid":true,"paper":"karo" optional,"functions":[{"expr":"0.5*x^2 - 2","label":"f","solution":false}],"points":[{"x":1,"y":2,"label":"A","showCoords":false,"solution":false}],"segments":[{"from":[x,y],"to":[x,y],"label":"…","dashed":false,"arrow":false,"solution":false}],"polygons":[{"points":[[x,y],…],"label":"…","solution":false}]}
  Formeln mit x, + - * / ^, Klammern, sqrt, abs, sin, cos, tan, ln, log, exp, pi, e. Für „Zeichne den Graphen“: Achsen ohne Funktion bzw. Funktion mit "solution": true.
kind "numberline" (Zahlenstrahl): {"min":Zahl,"max":Zahl,"step":Zahl,"subStep":Zahl optional,"hideNumbers":false,"marks":[{"value":Zahl,"label":"A","blank":false,"solution":false}]}`];

/* Weitere Typen (figures-subjects.js) hängen ihre Beschreibung an FIGURE_PROMPT_PARTS an */
function getFigurePromptGuide() {
  return FIGURE_PROMPT_PARTS.join('\n');
}

/* ---------- Figure-Element: anlegen, zeichnen, bearbeiten ---------- */

/* KI-Rohdaten {kind, size, caption, specJson} → {kind, size, caption, spec} oder null */
function normalizeAiFigure(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = figStr(raw.kind).trim();
  if (!FIGURE_KINDS[kind]) return null;
  let spec = raw.spec;
  if (!spec && typeof raw.specJson === 'string') {
    try {
      spec = JSON.parse(raw.specJson.replace(/^\s*```json\s*/i, '').replace(/```\s*$/i, ''));
    } catch (e) {
      console.warn('Grafikdaten nicht lesbar:', e, raw.specJson);
      return null;
    }
  }
  if (!spec || typeof spec !== 'object') return null;
  return {
    kind,
    size: FIGURE_SIZES[raw.size] ? raw.size : 'medium',
    caption: figStr(raw.caption).slice(0, 300),
    spec
  };
}

function readFigureData(figEl) {
  try { return JSON.parse(figEl.dataset.figure || 'null'); } catch (e) { return null; }
}

function createFigureElement(fig) {
  const el = document.createElement('figure');
  el.className = 'ws-figure';
  el.setAttribute('contenteditable', 'false');
  el.dataset.figure = JSON.stringify(fig);
  renderFigureInto(el);
  return el;
}

/* Zeichnet ein <figure> komplett neu aus data-figure (alter Inhalt wird verworfen) */
function renderFigureInto(el) {
  const fig = readFigureData(el);
  el.innerHTML = '';
  el.className = 'ws-figure';
  el.setAttribute('contenteditable', 'false');
  if (!fig || !FIGURE_KINDS[fig.kind]) {
    el.classList.add('ws-figure-error');
    const msg = document.createElement('div');
    msg.className = 'ws-figure-errmsg no-print';
    msg.textContent = '⚠️ Die KI-Grafikdaten waren unvollständig oder unbekannt. „🔄 KI“ erstellt sie neu.';
    const tools = document.createElement('div');
    tools.className = 'ws-figure-tools no-print';
    tools.innerHTML = `<button type="button" class="btn btn-xs" onclick="regenerateFigureWithAi(this)">🔄 KI</button>
      <button type="button" class="btn btn-xs btn-danger" onclick="removeFigure(this)">✕</button>`;
    el.appendChild(tools);
    el.appendChild(msg);
    return;
  }
  let size = FIGURE_SIZES[fig.size] ? fig.size : 'medium';
  const minSize = FIGURE_KINDS[fig.kind].minSize;
  if (minSize && FIGURE_SIZES[size] < FIGURE_SIZES[minSize]) size = minSize;
  el.classList.add('ws-figure-' + size);

  const tools = document.createElement('div');
  tools.className = 'ws-figure-tools no-print';
  tools.innerHTML = `
    <span class="ws-figure-kind">🖼️ ${escapeHtml(FIGURE_KINDS[fig.kind].label)}</span>
    <button type="button" class="btn btn-xs" onclick="openFigureEditor(this)" title="Beschriftungen und Werte bearbeiten">✏️ Bearbeiten</button>
    <button type="button" class="btn btn-xs" onclick="regenerateFigureWithAi(this)" title="Grafik von der KI neu erstellen oder ändern lassen">🔄 KI</button>
    <button type="button" class="btn btn-xs" onclick="cycleFigureSize(this)" title="Größe ändern">↕ ${escapeHtml(FIGURE_SIZE_LABELS[size])}</button>
    <button type="button" class="btn btn-xs btn-danger" onclick="removeFigure(this)" title="Grafik entfernen">✕</button>`;
  el.appendChild(tools);

  const maxHeightUnits = FIGURE_SIZES[size] / FIG_MM;
  const svg = svgEl('svg', { xmlns: FIG_NS, class: 'ws-figure-svg', role: 'img', 'font-family': 'Arial, Helvetica, sans-serif' });
  if (fig.caption) svg.setAttribute('aria-label', fig.caption);
  try {
    const { height, aiSketch } = FIGURE_KINDS[fig.kind].render(fig.spec || {}, { svg, maxHeightUnits });
    const h = Math.ceil(Math.max(20, height));
    svg.setAttribute('viewBox', `0 0 ${FIG_W} ${h}`);
    // Seitenverhältnis halten und auf die Größenstufe begrenzen
    const naturalMm = h * FIG_MM;
    const maxMm = FIGURE_SIZES[size];
    const widthPct = naturalMm > maxMm ? Math.max(35, (maxMm / naturalMm) * 100) : 100;
    svg.style.width = widthPct.toFixed(1) + '%';
    const wrap = document.createElement('div');
    wrap.className = 'ws-figure-canvas';
    wrap.appendChild(svg);
    el.appendChild(wrap);
    const problems = checkFigureLayout(svg);
    if (problems.length) {
      const warn = document.createElement('div');
      warn.className = 'ws-figure-warn no-print';
      warn.textContent = '⚠️ Bitte prüfen: ' + problems.join(', ');
      el.appendChild(warn);
    }
    if (aiSketch) {
      const note = document.createElement('div');
      note.className = 'ws-figure-note no-print';
      note.textContent = '✍️ Frei gezeichnete KI-Skizze: bitte fachlich prüfen. Bei Fehlern „🔄 KI“ mit Hinweis nutzen oder entfernen.';
      el.appendChild(note);
    }
  } catch (err) {
    if (err && err.figLoading) {
      el.classList.add('ws-figure-loading');
      const msg = document.createElement('div');
      msg.className = 'ws-figure-errmsg no-print';
      msg.textContent = '⏳ ' + err.message;
      el.appendChild(msg);
      err.figLoading.then(() => {
        if (!el.isConnected && !el.parentNode) return;
        renderFigureInto(el);
        refreshFigureWarnings(el.parentElement || el);
      }).catch(e => { msg.textContent = '⚠️ ' + (e.message || e); });
      return;
    }
    el.classList.add('ws-figure-error');
    const msg = document.createElement('div');
    msg.className = 'ws-figure-errmsg no-print';
    msg.textContent = `⚠️ Grafik konnte nicht gezeichnet werden (${err.message || err}). Über „Bearbeiten“ korrigieren oder entfernen.`;
    el.appendChild(msg);
  }
  if (fig.caption) {
    const cap = document.createElement('figcaption');
    cap.textContent = fig.caption;
    el.appendChild(cap);
  }
}

/* Einfache Prüfung nach dem Zeichnen: Texte, die sich überlappen oder herausragen.
   Funktioniert nur, wenn das SVG im Dokument hängt; sonst wird nichts gemeldet. */
function checkFigureLayout(svg) {
  if (!svg.isConnected || typeof svg.getBBox !== 'function') return [];
  const problems = [];
  try {
    const vb = svg.viewBox.baseVal;
    // Texte in verschachtelten SVGs (Strukturformeln, KI-Skizzen) haben eigene Koordinaten: nicht prüfen
    const texts = Array.from(svg.querySelectorAll('text')).filter(t => !t.closest('.fig-stu') && !t.closest('.fig-sol') &&
      !t.hasAttribute('transform') && t.ownerSVGElement === svg);
    const boxes = texts.map(t => t.getBBox()).filter(b => b.width > 0);
    if (boxes.some(b => b.x < -2 || b.x + b.width > vb.width + 2)) problems.push('Text ragt über den Rand');
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (ox > 3 && oy > 3) overlaps++;
      }
    }
    if (overlaps) problems.push(`${overlaps} Beschriftung(en) überlappen`);
  } catch (e) { /* getBBox kann bei display:none fehlschlagen */ }
  return problems;
}

function rerenderAllFigures(root) {
  (root || document).querySelectorAll('figure.ws-figure').forEach(el => {
    if (el.dataset.figure) renderFigureInto(el);
  });
}

/* Nach dem Einhängen ins Dokument erneut zeichnen, damit die Layoutprüfung messen kann */
function refreshFigureWarnings(root) {
  (root || document).querySelectorAll('figure.ws-figure').forEach(el => {
    const svg = el.querySelector('svg');
    if (!svg) return;
    el.querySelectorAll('.ws-figure-warn').forEach(w => w.remove());
    const problems = checkFigureLayout(svg);
    if (problems.length) {
      const warn = document.createElement('div');
      warn.className = 'ws-figure-warn no-print';
      warn.textContent = '⚠️ Bitte prüfen: ' + problems.join(', ');
      const cap = el.querySelector('figcaption');
      el.insertBefore(warn, cap || null);
    }
  });
}

function cycleFigureSize(btn) {
  const el = btn.closest('figure.ws-figure');
  const fig = readFigureData(el);
  if (!fig) return;
  const order = ['small', 'medium', 'large'];
  fig.size = order[(order.indexOf(fig.size) + 1) % order.length];
  el.dataset.figure = JSON.stringify(fig);
  renderFigureInto(el);
  refreshFigureWarnings(el.parentElement);
}

function removeFigure(btn) {
  const el = btn.closest('figure.ws-figure');
  if (el && confirm('Grafik aus der Aufgabe entfernen?')) el.remove();
}

/* ---------- Bearbeiten-Dialog: alle Texte und Zahlen der Grafik als Formular ---------- */

let editingFigureEl = null;

const FIG_FIELD_NAMES = {
  title: 'Titel', label: 'Beschriftung', name: 'Name', caption: 'Bildunterschrift', categories: 'Kategorien',
  values: 'Werte', unit: 'Einheit', xLabel: 'x-Achse', yLabel: 'y-Achse', station: 'Station', elevation: 'Höhe (m)',
  location: 'Lage', temperature: 'Temperatur (°C, 12 Werte)', precipitation: 'Niederschlag (mm, 12 Werte)',
  year: 'Jahr', dateLabel: 'Datumstext', from: 'von', to: 'bis', start: 'Start', end: 'Ende', step: 'Schritt',
  expr: 'Funktionsterm', x: 'x', y: 'y', min: 'Minimum', max: 'Maximum', value: 'Wert', xMin: 'x min', xMax: 'x max',
  yMin: 'y min', yMax: 'y max', xStep: 'x-Schritt', yStep: 'y-Schritt', subStep: 'Zwischenschritt', centerLabel: 'Mitte',
  blank: 'als Lücke', blankYear: 'Jahr als Lücke', blankLabel: 'Pfeiltext als Lücke', solution: 'nur in Lösung',
  studentDraws: 'Schüler zeichnen selbst', showValues: 'Werte anzeigen', hideTotals: 'Summen ausblenden',
  emphasis: 'hervorheben', dashed: 'gestrichelt', bidirectional: 'Pfeil in beide Richtungen', grid: 'Gitter',
  showCoords: 'Koordinaten anzeigen', hideNumbers: 'Zahlen ausblenden', level: 'Ebene', group: 'Gruppe',
  smiles: 'SMILES-Code', formula: 'Summenformel', operator: 'Zeichen', text: 'Text', part: 'Teil', mark: 'Nummer',
  lat: 'Breite (lat)', lon: 'Länge (lon)', region: 'Region', ids: 'Gebiete (Codes/Namen)', legend: 'Legende',
  names: 'Namen anzeigen', countryNames: 'Ländernamen', riverNames: 'Flussnamen', rivers: 'Flüsse', scale: 'Maßstab',
  closed: 'geschlossen', variable: 'veränderbar', blankValue: 'Wert als Lücke', style: 'Darstellung', template: 'Vorlage',
  plus: 'Pluspol', direction: 'Richtung', letter: 'Buchstabe'
};
const FIG_GROUP_NAMES = { circuit: 'Schaltung', items: 'Element', highlight: 'Markierung', places: 'Ort', routes: 'Route', labels: 'Beschriftung', series: 'Datenreihe', events: 'Ereignis', periods: 'Zeitraum', nodes: 'Element', edges: 'Pfeil', functions: 'Funktion', points: 'Punkt', segments: 'Strecke', polygons: 'Vieleck', marks: 'Markierung' };
const FIG_HIDDEN_KEYS = new Set(['svg', 'bbox', 'id', 'type', 'layout', 'shape', 'from', 'to', 'points', 'paper', 'center', 'arrow', 'closed', 'equalScale', 'arrows']);

const FIGURE_PART_NAMES = {
  series: 'Reihenschaltung', parallel: 'Parallelschaltung', battery: 'Batterie', source: 'Spannungsquelle', ac: 'Wechselspannung',
  lamp: 'Lampe', resistor: 'Widerstand', switch: 'Schalter', ammeter: 'Strommesser', voltmeter: 'Spannungsmesser',
  motor: 'Motor', led: 'LED', diode: 'Diode', capacitor: 'Kondensator', fuse: 'Sicherung', bell: 'Klingel', wire: 'Leitung'
};

function openFigureEditor(btn) {
  editingFigureEl = btn.closest('figure.ws-figure');
  const fig = readFigureData(editingFigureEl);
  if (!fig) return;
  document.getElementById('figEditKind').textContent = FIGURE_KINDS[fig.kind]?.label || fig.kind;
  document.getElementById('figEditCaption').value = fig.caption || '';
  document.getElementById('figEditJson').value = JSON.stringify(fig.spec, null, 2);
  document.getElementById('figEditFields').innerHTML = buildFigureFields(fig.spec);
  document.getElementById('figEditJsonWrap').open = false;
  openModal('figureEditModal');
}

function buildFigureFields(spec) {
  const rows = [];
  const field = (path, key, value) => {
    const name = FIG_FIELD_NAMES[key] || key;
    const p = escapeHtml(JSON.stringify(path));
    if (typeof value === 'boolean') {
      return `<label class="fig-field fig-field-check"><input type="checkbox" data-path="${p}" data-kind="bool" ${value ? 'checked' : ''}/> ${escapeHtml(name)}</label>`;
    }
    if (Array.isArray(value)) {
      return `<label class="fig-field"><span>${escapeHtml(name)}</span><input class="form-control" data-path="${p}" data-kind="${value.every(v => typeof v === 'number') ? 'numlist' : 'strlist'}" value="${escapeHtml(value.map(v => typeof v === 'number' ? figNum(v, 4) : v).join(value.every(v => typeof v === 'number') ? '; ' : ' | '))}"/></label>`;
    }
    return `<label class="fig-field"><span>${escapeHtml(name)}</span><input class="form-control" data-path="${p}" data-kind="${typeof value === 'number' ? 'num' : 'str'}" value="${escapeHtml(typeof value === 'number' ? figNum(value, 4) : value)}"/></label>`;
  };
  const walk = (obj, path, depth) => {
    const simple = [];
    Object.entries(obj).forEach(([k, v]) => {
      if (FIG_HIDDEN_KEYS.has(k) && !(k === 'from' || k === 'to') ) return;
      if ((k === 'from' || k === 'to') && (Array.isArray(v) || typeof v === 'string')) return;
      if (v && typeof v === 'object' && !Array.isArray(v)) return;
      if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) return;
      simple.push(field([...path, k], k, v));
    });
    if (simple.length) rows.push(`<div class="fig-field-row">${simple.join('')}</div>`);
    Object.entries(obj).forEach(([k, v]) => {
      if (depth > 6) return;
      if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) {
        v.forEach((item, i) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return;
          const typeName = item.type && FIGURE_PART_NAMES[item.type] ? ` (${FIGURE_PART_NAMES[item.type]})` : '';
          rows.push(`<div class="fig-field-group" style="margin-left:${Math.min(depth, 4) * 10}px">${escapeHtml(FIG_GROUP_NAMES[k] || k)} ${i + 1}${escapeHtml(typeName)}</div>`);
          walk(item, [...path, k, i], depth + 1);
        });
      } else if (v && typeof v === 'object' && !Array.isArray(v) && !FIG_HIDDEN_KEYS.has(k)) {
        rows.push(`<div class="fig-field-group">${escapeHtml(FIG_GROUP_NAMES[k] || k)}</div>`);
        walk(v, [...path, k], depth + 1);
      }
    });
  };
  walk(spec || {}, [], 0);
  return rows.join('') || '<div class="hint">Keine bearbeitbaren Felder. Nutze die Rohdaten unten.</div>';
}

function setByPath(obj, path, value) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
  o[path[path.length - 1]] = value;
}

function saveFigureEditor() {
  if (!editingFigureEl) return;
  const fig = readFigureData(editingFigureEl);
  if (!fig) return;
  let spec;
  const jsonWrap = document.getElementById('figEditJsonWrap');
  if (jsonWrap.open) {
    try {
      spec = JSON.parse(document.getElementById('figEditJson').value);
    } catch (e) {
      return showToast('Die Rohdaten sind kein gültiges JSON.');
    }
  } else {
    spec = JSON.parse(JSON.stringify(fig.spec || {}));
    document.querySelectorAll('#figEditFields [data-path]').forEach(inp => {
      const path = JSON.parse(inp.dataset.path);
      const kind = inp.dataset.kind;
      let v;
      if (kind === 'bool') v = inp.checked;
      else if (kind === 'num') v = figToNumber(inp.value, 0);
      else if (kind === 'numlist') v = inp.value.split(/[;\s]+/).filter(Boolean).map(x => figToNumber(x, 0));
      else if (kind === 'strlist') v = inp.value.split('|').map(x => x.trim());
      else v = inp.value;
      setByPath(spec, path, v);
    });
  }
  fig.spec = spec;
  fig.caption = document.getElementById('figEditCaption').value.trim();
  editingFigureEl.dataset.figure = JSON.stringify(fig);
  renderFigureInto(editingFigureEl);
  refreshFigureWarnings(editingFigureEl.parentElement);
  closeModal('figureEditModal');
  editingFigureEl = null;
}

/* ---------- Farbe / Graustufen ---------- */

function setWorksheetColor(on) {
  const sheet = document.getElementById('printArea');
  if (sheet) sheet.classList.toggle('ws-color', !!on);
  const btn = document.getElementById('toggleColorBtn');
  if (btn) {
    btn.textContent = on ? '🎨 Farbe: An' : '🎨 Farbe: Aus (S/W-Druck)';
    btn.className = on ? 'btn btn-xs btn-success' : 'btn btn-xs';
  }
}

function toggleWorksheetColor() {
  const sheet = document.getElementById('printArea');
  setWorksheetColor(!sheet.classList.contains('ws-color'));
}
