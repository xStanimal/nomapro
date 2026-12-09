/* =========================================================
   GRAFIKEN FÜR FACHINHALTE (wird nach figures.js geladen)
   Karten, Molekül-/Strukturformeln, Schaltpläne, beschriftete Skizzen,
   freie KI-Skizze (streng gefiltert).
   ========================================================= */

/* ---------- Nachladen großer Dateien (lokal, kein CDN) ---------- */

const figScriptPromises = {};

function figLoadScript(src) {
  if (!figScriptPromises[src]) {
    figScriptPromises[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => { delete figScriptPromises[src]; reject(new Error(src + ' konnte nicht geladen werden')); };
      document.head.appendChild(s);
    });
  }
  return figScriptPromises[src];
}

const FIG_ASSETS = {
  map: { src: 'vendor/mapdata.js', ready: () => !!window.FIG_MAP_DATA, label: 'Kartendaten' },
  molecule: { src: 'vendor/smiles-drawer.min.js', ready: () => !!window.SmilesDrawer, label: 'Chemie-Bibliothek' }
};

/* Renderer werfen das, wenn noch Daten fehlen; renderFigureInto lädt nach und zeichnet neu */
function figNeedAsset(kind) {
  const a = FIG_ASSETS[kind];
  const err = new Error(a.label + ' werden geladen…');
  err.figLoading = figLoadScript(a.src);
  return err;
}

/* Vor dem Zeichnen eines ganzen Blatts alles Nötige laden (für korrekte Seitenschätzung) */
async function ensureFigureAssets(kinds) {
  const needed = [...new Set(kinds)].filter(k => FIG_ASSETS[k] && !FIG_ASSETS[k].ready());
  await Promise.all(needed.map(k => figLoadScript(FIG_ASSETS[k].src).catch(e => console.warn(e))));
}

/* ---------- Karten ---------- */

const FIG_MAP_REGIONS = {
  world: { b: [-180, -58, 180, 84], name: 'Welt' },
  europe: { b: [-25, 34, 45, 71.5], name: 'Europa' },
  'central-europe': { b: [2, 44.5, 24, 56], name: 'Mitteleuropa' },
  germany: { b: [5.4, 47.1, 15.4, 55.2], name: 'Deutschland' },
  mediterranean: { b: [-10, 29, 37, 47.5], name: 'Mittelmeerraum' },
  africa: { b: [-20, -36, 53, 38], name: 'Afrika' },
  asia: { b: [25, -11, 150, 78], name: 'Asien' },
  'middle-east': { b: [24, 12, 64, 43], name: 'Naher Osten' },
  'north-america': { b: [-170, 7, -50, 84], name: 'Nordamerika' },
  'south-america': { b: [-85, -57, -33, 14], name: 'Südamerika' },
  oceania: { b: [110, -48, 180, 0], name: 'Ozeanien' }
};

function figDecodeRing(arr) {
  const pts = [];
  for (let i = 0; i < arr.length; i += 2) pts.push([arr[i] / 100, arr[i + 1] / 100]);
  return pts;
}

function figMatchFeatures(ids, D, includeStates) {
  const wanted = figArr(ids).map(x => figStr(x).trim().toLowerCase()).filter(Boolean);
  const found = [];
  wanted.forEach(w => {
    const st = D.states.find(s => 'de-' + s.id.toLowerCase() === w || s.n.toLowerCase() === w || (includeStates && s.id.toLowerCase() === w));
    const c = D.countries.find(c => c.id.toLowerCase() === w || c.n.toLowerCase() === w);
    if (includeStates && st) found.push({ ...st, isState: true });
    else if (c) found.push(c);
    else if (st) found.push({ ...st, isState: true });
  });
  return found;
}

function renderMapFigure(spec, ctx) {
  if (!window.FIG_MAP_DATA) throw figNeedAsset('map');
  const D = window.FIG_MAP_DATA;
  const svg = ctx.svg;
  const custom = figArr(spec.bbox).map(v => figToNumber(v));
  const regionKey = FIG_MAP_REGIONS[spec.region] ? spec.region : 'europe';
  const bbox = custom.length === 4 && custom.every(Number.isFinite) && custom[2] > custom[0] && custom[3] > custom[1]
    ? custom : FIG_MAP_REGIONS[regionKey].b;
  const isWorld = regionKey === 'world' && custom.length !== 4;
  const isGermany = regionKey === 'germany' && custom.length !== 4;
  const midLat = (bbox[1] + bbox[3]) / 2;
  const kx = isWorld ? 1 : Math.cos(midLat * Math.PI / 180);
  const projY = (lat) => isWorld
    ? 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * Math.max(-85, Math.min(85, lat)) * Math.PI / 180)) * 180 / Math.PI
    : lat;
  const xMin = bbox[0] * kx, xMax = bbox[2] * kx;
  const yMin = projY(bbox[1]), yMax = projY(bbox[3]);

  let top = 4;
  if (spec.title) {
    const t = svgText(svg, FIG_W / 2, top + 15, spec.title, { anchor: 'middle', weight: 700, size: 14, maxWidth: FIG_W - 20 });
    top += t.height + 6;
  }
  const highlights = figArr(spec.highlight).map((h, i) => ({
    feats: figMatchFeatures(h?.ids || (h?.id ? [h.id] : []), D, isGermany),
    label: figStr(h?.label), group: Math.max(1, Math.min(5, Math.round(figToNumber(h?.group, i + 1)))),
    names: !!h?.names, mark: figStr(h?.mark), blank: !!h?.blank
  }));
  const legendItems = highlights.filter(h => h.label);
  const routes = figArr(spec.routes);
  const routeLegend = routes.filter(r => r?.legend);
  const legendRows = Math.ceil((legendItems.length + routeLegend.length) / 2);
  const legendH = legendRows ? legendRows * 20 + 8 : 0;

  const maxH = Math.max(120, ctx.maxHeightUnits - top - legendH - 8);
  const s = Math.min(FIG_W / (xMax - xMin), maxH / (yMax - yMin));
  const mapW = s * (xMax - xMin), mapH = s * (yMax - yMin);
  const ox = (FIG_W - mapW) / 2;
  const P = (lon, lat) => [(lon * kx - xMin) * s, (yMax - projY(lat)) * s];
  const inView = (lon, lat) => lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];

  // Kartenfeld schneidet alles am Rand ab (verschachteltes svg, keine IDs nötig)
  const frame = svgEl('svg', { x: ox, y: top, width: mapW, height: mapH, viewBox: `0 0 ${mapW} ${mapH}`, overflow: 'hidden' }, svg);
  svgEl('rect', { x: 0, y: 0, width: mapW, height: mapH, class: 'fig-map-sea' }, frame);

  const ringPath = (ring) => {
    let d = '';
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    ring.forEach(([lon, lat], i) => {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      const [x, y] = P(lon, lat);
      d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    });
    if (maxLon < bbox[0] - 2 || minLon > bbox[2] + 2 || maxLat < bbox[1] - 2 || minLat > bbox[3] + 2) return '';
    return d + 'Z';
  };
  const featPath = (f) => f.r.map(r => ringPath(figDecodeRing(r))).join('');

  // Land
  const highlightIds = new Map();
  highlights.forEach(h => h.feats.forEach(f => highlightIds.set((f.isState ? 'S' : 'C') + f.id, h.group)));
  D.countries.forEach(c => {
    const d = featPath(c);
    if (!d) return;
    const hg = highlightIds.get('C' + c.id);
    const cls = hg ? `fig-map-land fig-map-h${hg}` : (isGermany && c.id !== 'DE' ? 'fig-map-land fig-map-other' : 'fig-map-land');
    svgEl('path', { d, class: cls }, frame);
  });
  const drawStates = isGermany || highlights.some(h => h.feats.some(f => f.isState));
  if (drawStates) {
    D.states.forEach(st => {
      const d = featPath(st);
      if (!d) return;
      const hg = highlightIds.get('S' + st.id);
      svgEl('path', { d, class: hg ? `fig-map-state fig-map-h${hg}` : 'fig-map-state' }, frame);
    });
  }
  // Gewässer
  D.lakes.forEach(l => { const d = featPath(l); if (d) svgEl('path', { d, class: 'fig-map-lake' }, frame); });
  const riverSel = spec.rivers === true ? null : figArr(spec.rivers).map(r => figStr(r).toLowerCase());
  const riverLabels = [];
  if (spec.rivers === true || (riverSel && riverSel.length)) {
    D.rivers.forEach(rv => {
      if (riverSel && !riverSel.includes(rv.n.toLowerCase())) return;
      let best = null;
      rv.r.forEach(line => {
        const pts = figDecodeRing(line).filter(([lon, lat]) => lon > bbox[0] - 3 && lon < bbox[2] + 3 && lat > bbox[1] - 3 && lat < bbox[3] + 3);
        if (pts.length < 2) return;
        const d = pts.map(([lon, lat], i) => { const [x, y] = P(lon, lat); return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1); }).join('');
        svgEl('path', { d, class: 'fig-map-river' }, frame);
        const vis = pts.filter(([lon, lat]) => inView(lon, lat));
        if (vis.length && (!best || vis.length > best.length)) best = vis;
      });
      if (best && spec.riverNames !== false && riverSel) riverLabels.push({ name: rv.n, pt: best[Math.floor(best.length / 2)] });
    });
  }

  // Schwerpunkt der größten Fläche eines Gebiets (in Kartenkoordinaten)
  const centroid = (f) => {
    let bestA = 0, bestC = null;
    f.r.forEach(r => {
      const pts = figDecodeRing(r).map(([lon, lat]) => P(lon, lat));
      let a = 0, cx = 0, cy = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const cr = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
        a += cr; cx += (pts[j][0] + pts[i][0]) * cr; cy += (pts[j][1] + pts[i][1]) * cr;
      }
      a /= 2;
      if (Math.abs(a) > bestA && a !== 0) { bestA = Math.abs(a); bestC = [cx / (6 * a), cy / (6 * a)]; }
    });
    return bestC && { x: bestC[0], y: bestC[1], area: bestA };
  };

  const labelLayer = svgEl('g', {}, svg);
  const placedBoxes = [];
  const fits = (b) => b.x >= ox && b.x + b.w <= ox + mapW && b.y >= top && b.y + b.h <= top + mapH &&
    !placedBoxes.some(p => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y);
  const addCentered = (text, cx, cy, opts = {}) => {
    const size = opts.size || 11;
    const w = figTextWidth(text, size) + 4, h = size + 3;
    const b = { x: cx - w / 2, y: cy - h / 2, w, h };
    if (!opts.force && !fits(b)) return false;
    placedBoxes.push(b);
    svgLabel(labelLayer, cx, cy, text, { anchor: 'middle', valign: 'middle', size, weight: opts.weight, cls: 'fig-map-label', blank: opts.blank, maxWidth: 140 });
    return true;
  };

  // Routen (Feldzüge, Handelswege, Wanderungen)
  routes.forEach((rt, ri) => {
    const pts = figArr(rt?.points).map(p => [figToNumber(p?.lon), figToNumber(p?.lat)]).filter(p => p.every(Number.isFinite)).map(([lon, lat]) => {
      const [x, y] = P(lon, lat); return [x + ox, y + top];
    });
    if (pts.length < 2) return;
    const grp = Math.max(1, Math.min(5, Math.round(figToNumber(rt?.group, ri + 1))));
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      const off = pts.length === 2 ? 0.18 : 0.08;
      d += ` Q${(mx - (y1 - y0) * off).toFixed(1)} ${(my + (x1 - x0) * off).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    const g = svgEl('g', { class: rt?.solution ? 'fig-sol' : '' }, svg);
    svgEl('path', { d, class: `fig-map-route fig-r${grp}` + (rt?.dashed ? ' fig-dashed' : '') }, g);
    const [xa, ya] = pts[pts.length - 2], [xb, yb] = pts[pts.length - 1];
    const ang = Math.atan2(yb - (ya + yb) / 2 - (xb - xa) * 0.0, xb - (xa + xb) / 2);
    svgArrowHead(g, xb, yb, ang, 11, `fig-map-routehead fig-r${grp}`);
    if (rt?.label) {
      const mid = pts[Math.floor((pts.length - 1) / 2)];
      const nxt = pts[Math.floor((pts.length - 1) / 2) + 1];
      addCentered(figStr(rt.label), (mid[0] + nxt[0]) / 2, (mid[1] + nxt[1]) / 2 - 10, { size: 11, weight: 700, force: true, blank: !!rt.blankLabel });
    }
  });

  // Orte
  const places = figArr(spec.places).map(p => ({
    name: figStr(p?.name), lat: figToNumber(p?.lat), lon: figToNumber(p?.lon),
    type: figStr(p?.type || 'city'), blank: !!p?.blank, number: figStr(p?.mark)
  })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && inView(p.lon, p.lat));
  const placeLayer = svgEl('g', {}, svg);
  places.forEach(p => {
    const [x0, y0] = P(p.lon, p.lat);
    const x = x0 + ox, y = y0 + top;
    if (p.type === 'capital') {
      svgEl('rect', { x: x - 4.5, y: y - 4.5, width: 9, height: 9, class: 'fig-map-place' }, placeLayer);
      svgEl('circle', { cx: x, cy: y, r: 1.8, class: 'fig-map-place-dot' }, placeLayer);
    } else if (p.type === 'battle') {
      svgEl('line', { x1: x - 5, y1: y - 5, x2: x + 5, y2: y + 5, class: 'fig-map-battle' }, placeLayer);
      svgEl('line', { x1: x - 5, y1: y + 5, x2: x + 5, y2: y - 5, class: 'fig-map-battle' }, placeLayer);
    } else if (p.type === 'mountain') {
      svgEl('polygon', { points: `${x},${y - 6} ${x - 6},${y + 4} ${x + 6},${y + 4}`, class: 'fig-map-place' }, placeLayer);
    } else {
      svgEl('circle', { cx: x, cy: y, r: p.type === 'point' ? 3 : 3.8, class: 'fig-map-place' }, placeLayer);
    }
    placedBoxes.push({ x: x - 5, y: y - 5, w: 10, h: 10 });
  });
  // Gebietsnamen / Markierungen
  highlights.forEach(h => {
    if (!h.names && !h.mark) return;
    h.feats.forEach(f => {
      const c = centroid(f);
      if (!c) return;
      const text = h.mark || f.n;
      addCentered(text, c.x + ox, c.y + top, { size: h.mark ? 13 : 11, weight: 700, force: true, blank: h.blank && !h.mark });
    });
  });
  places.forEach(p => {
    const [x0, y0] = P(p.lon, p.lat);
    const x = x0 + ox, y = y0 + top;
    const text = p.number || p.name;
    if (!text) return;
    const size = 11.5;
    const w = (p.blank && !p.number ? Math.max(70, figTextWidth(text, size)) : figTextWidth(text, size)) + 4;
    const h = size + 4;
    const cands = [
      { x: x + 7, y: y - h / 2, a: 'start' }, { x: x - 7 - w, y: y - h / 2, a: 'end' },
      { x: x - w / 2, y: y - 7 - h, a: 'middle' }, { x: x - w / 2, y: y + 7, a: 'middle' },
      { x: x + 6, y: y - h - 2, a: 'start' }, { x: x + 6, y: y + 2, a: 'start' }
    ];
    const c = cands.find(c => fits({ x: c.x, y: c.y, w, h })) || cands[0];
    placedBoxes.push({ x: c.x, y: c.y, w, h });
    const tx = c.a === 'start' ? c.x + 2 : c.a === 'end' ? c.x + w - 2 : c.x + w / 2;
    svgLabel(labelLayer, tx, c.y + h / 2, text, { anchor: c.a, valign: 'middle', size, weight: p.type === 'capital' ? 700 : undefined, cls: 'fig-map-label', blank: p.blank && !p.number });
  });

  if (spec.countryNames) {
    const minArea = mapW * mapH * 0.004;
    const list = drawStates && isGermany ? D.states : D.countries;
    list.map(f => ({ f, c: centroid(f) })).filter(o => o.c && o.c.area > minArea)
      .sort((a, b) => b.c.area - a.c.area)
      .forEach(({ f, c }) => addCentered(f.n, c.x + ox, c.y + top, { size: c.area > minArea * 6 ? 11 : 9.5 }));
  }
  riverLabels.forEach(rl => {
    const [x, y] = P(rl.pt[0], rl.pt[1]);
    addCentered(rl.name, x + ox + 4, y + top - 8, { size: 10, force: false });
  });

  // Rahmen, Maßstab, Legende
  svgEl('rect', { x: ox, y: top, width: mapW, height: mapH, class: 'fig-map-frame' }, svg);
  if (!isWorld && spec.scale !== false) {
    const kmPerUnit = 111.32 / s;
    const target = kmPerUnit * mapW / 5;
    const nice = figNiceStep(target, 1);
    const len = nice / kmPerUnit;
    const sx = ox + 10, sy = top + mapH - 12;
    svgEl('rect', { x: sx - 4, y: sy - 15, width: len + 8 + figTextWidth(nice + ' km', 10) + 6, height: 22, class: 'fig-map-scalebg' }, svg);
    svgEl('rect', { x: sx, y: sy - 3, width: len / 2, height: 5, class: 'fig-map-scale-dark' }, svg);
    svgEl('rect', { x: sx + len / 2, y: sy - 3, width: len / 2, height: 5, class: 'fig-map-scale-light' }, svg);
    svgText(svg, sx + len + 5, sy + 3, `${figNum(nice, 0)} km`, { size: 10 });
    svgText(svg, sx, sy - 6, '0', { size: 9 });
  }
  let ly = top + mapH + 10;
  const legend = [...legendItems.map(h => ({ cls: `fig-map-h${h.group}`, label: h.label, route: false })),
    ...routeLegend.map((r, i) => ({ cls: `fig-r${Math.max(1, Math.min(5, Math.round(figToNumber(r.group, routes.indexOf(r) + 1))))}`, label: figStr(r.legend), route: true }))];
  legend.forEach((item, i) => {
    const col = i % 2, x = ox + col * (mapW / 2);
    const y = ly + Math.floor(i / 2) * 20;
    if (item.route) svgEl('line', { x1: x, y1: y + 7, x2: x + 22, y2: y + 7, class: `fig-map-route ${item.cls}` }, svg);
    else svgEl('rect', { x, y, width: 22, height: 14, class: `fig-map-land ${item.cls}` }, svg);
    svgText(svg, x + 28, y + 11, item.label, { size: 11.5, maxWidth: mapW / 2 - 40 });
  });
  return { height: top + mapH + legendH + 4 };
}

/* ---------- Molekül- und Strukturformeln (SmilesDrawer, lokal eingebunden) ---------- */

function renderMoleculeFigure(spec, ctx) {
  if (!window.SmilesDrawer) throw figNeedAsset('molecule');
  const svg = ctx.svg;
  let items = figArr(spec.items);
  if (!items.length && spec.smiles) items = [{ smiles: spec.smiles, label: spec.label, blank: spec.blank }];
  if (!items.length) throw new Error('Keine Moleküle angegeben');
  const full = spec.style === 'full';
  const drawer = new SmilesDrawer.SvgDrawer({
    width: 300, height: 220, bondThickness: 1.2, bondLength: 30, padding: 6,
    showCarbons: full ? 'all' : 'default', explicitHydrogens: true, compactDrawing: !full,
    fontSizeLarge: 10, fontSizeSmall: 6
  });
  const parts = items.map(it => {
    if (it && it.operator) return { op: figStr(it.operator) };
    const smiles = figStr(it?.smiles).trim();
    if (!smiles) return { op: figStr(it?.text || '') };
    const tmp = document.createElementNS(FIG_NS, 'svg');
    let error = null;
    SmilesDrawer.parse(smiles, tree => {
      try { drawer.draw(tree, tmp, 'light'); } catch (e) { error = e; }
    }, e => { error = e; });
    if (error) throw new Error(`Formel „${smiles}" ungültig`);
    tmp.querySelectorAll('style').forEach(st => st.remove());
    const vb = (tmp.getAttribute('viewBox') || '0 0 100 100').split(/\s+/).map(Number);
    return { tmp, vb, label: figStr(it?.label), blank: !!it?.blank, formula: figStr(it?.formula) };
  });
  // Größe: alle Moleküle im gleichen Maßstab, Zeile über die ganze Breite
  const mols = parts.filter(p => p.tmp);
  const opW = 34;
  const ops = parts.length - mols.length;
  const maxHeight = Math.min(ctx.maxHeightUnits - 40, 260);
  const rawW = mols.reduce((a, m) => a + m.vb[2], 0);
  const rawH = Math.max(...mols.map(m => m.vb[3]));
  const scale = Math.min((FIG_W - 10 - ops * opW - mols.length * 10) / rawW, maxHeight / rawH, 2.6);
  const rowH = rawH * scale;
  let x = (FIG_W - (rawW * scale + ops * opW + mols.length * 10)) / 2;
  const top = 6;
  let labelBottom = top + rowH;
  parts.forEach(p => {
    if (!p.tmp) {
      svgText(svg, x + opW / 2, top + rowH / 2, p.op, { anchor: 'middle', valign: 'middle', size: 22, weight: 700 });
      x += opW;
      return;
    }
    const w = p.vb[2] * scale, h = p.vb[3] * scale;
    const nested = svgEl('svg', { x: x + 5, y: top + (rowH - h) / 2, width: w, height: h, viewBox: p.vb.join(' '), class: 'fig-mol', overflow: 'visible' }, svg);
    while (p.tmp.firstChild) nested.appendChild(p.tmp.firstChild);
    let ly = top + rowH + 16;
    if (p.formula) {
      svgText(svg, x + 5 + w / 2, ly, p.formula, { anchor: 'middle', size: 12 });
      ly += 16;
    }
    if (p.label) {
      const t = svgLabel(svg, x + 5 + w / 2, ly, p.label, { anchor: 'middle', size: 12.5, weight: 700, blank: p.blank, maxWidth: Math.max(110, w) });
      ly += t.height;
    }
    labelBottom = Math.max(labelBottom, ly);
    x += w + 10;
  });
  return { height: labelBottom + 6 };
}

/* ---------- Schaltpläne (Schaltzeichen nach DIN, Baumstruktur Reihe/Parallel) ---------- */

const FIG_CIRCUIT_U = 46;    // Rastermaß

const FIG_CIRCUIT_PARTS = ['battery', 'source', 'ac', 'lamp', 'resistor', 'switch', 'ammeter', 'voltmeter', 'motor', 'led', 'diode', 'capacitor', 'fuse', 'bell', 'wire', 'meter'];

function figCircuitNorm(node) {
  if (!node || typeof node !== 'object') return { type: 'wire' };
  if (node.type === 'series' || node.type === 'parallel') {
    return { type: node.type, items: figArr(node.items).map(figCircuitNorm) };
  }
  return { ...node, type: FIG_CIRCUIT_PARTS.includes(node.type) ? node.type : 'resistor' };
}

function figCircuitSize(n) {
  const U = FIG_CIRCUIT_U;
  if (n.type === 'series') {
    const s = n.items.map(figCircuitSize);
    return { w: s.reduce((a, b) => a + b.w, 0) + U * 0.4 * Math.max(0, s.length - 1), up: Math.max(U * 0.5, ...s.map(x => x.up)), down: Math.max(U * 0.5, ...s.map(x => x.down)) };
  }
  if (n.type === 'parallel') {
    const s = n.items.map(figCircuitSize);
    const w = Math.max(...s.map(x => x.w)) + U;
    const hs = s.map(x => x.up + x.down);
    const total = hs.reduce((a, b) => a + b, 0) + U * 0.3 * Math.max(0, s.length - 1);
    // erste Zweig liegt auf der Hauptlinie
    return { w, up: s[0].up, down: total - s[0].up, branches: s };
  }
  if (n.type === 'wire') return { w: U * 0.6, up: U * 0.3, down: U * 0.3 };
  const labelDown = (n.label ? 18 : 0) + (n.value ? 16 : 0);
  return { w: U * 1.5, up: U * 0.55, down: U * 0.45 + labelDown };
}

function figDrawCircuitPart(g, n, x, y, w) {
  const U = FIG_CIRCUIT_U;
  const cx = x + w / 2;
  const line = (x1, y1, x2, y2, cls = 'fig-wire') => svgEl('line', { x1, y1, x2, y2, class: cls }, g);
  const r = U * 0.28;
  const meter = (letter) => {
    line(x, y, cx - r, y); line(cx + r, y, x + w, y);
    svgEl('circle', { cx, cy: y, r, class: 'fig-comp' }, g);
    svgText(g, cx, y, letter, { anchor: 'middle', valign: 'middle', size: 15, weight: 700 });
  };
  switch (n.type) {
    case 'battery':
    case 'source': {
      const gap = 5;
      line(x, y, cx - gap, y); line(cx + gap, y, x + w, y);
      // langer Strich = Pluspol
      const plusLeft = n.plus !== 'right';
      line(cx - gap, y - (plusLeft ? 15 : 8), cx - gap, y + (plusLeft ? 15 : 8), 'fig-comp-line');
      line(cx + gap, y - (plusLeft ? 8 : 15), cx + gap, y + (plusLeft ? 8 : 15), 'fig-comp-line' + (plusLeft ? ' fig-comp-thick' : ''));
      if (n.showPoles !== false) {
        svgText(g, cx - gap - 9, y - 10, plusLeft ? '+' : '−', { anchor: 'middle', size: 12, weight: 700 });
        svgText(g, cx + gap + 9, y - 10, plusLeft ? '−' : '+', { anchor: 'middle', size: 12, weight: 700 });
      }
      break;
    }
    case 'ac':
      meter('');
      svgEl('path', { d: `M${cx - r * 0.6} ${y} q ${r * 0.3} ${-r * 0.6} ${r * 0.6} 0 t ${r * 0.6} 0`, class: 'fig-comp-open' }, g);
      break;
    case 'lamp': {
      line(x, y, cx - r, y); line(cx + r, y, x + w, y);
      svgEl('circle', { cx, cy: y, r, class: 'fig-comp' }, g);
      const d = r * 0.7071;
      line(cx - d, y - d, cx + d, y + d, 'fig-comp-line'); line(cx - d, y + d, cx + d, y - d, 'fig-comp-line');
      break;
    }
    case 'resistor':
    case 'fuse': {
      const rw = U * 0.7, rh = U * 0.26;
      line(x, y, cx - rw / 2, y); line(cx + rw / 2, y, x + w, y);
      svgEl('rect', { x: cx - rw / 2, y: y - rh / 2, width: rw, height: rh, class: 'fig-comp' }, g);
      if (n.type === 'fuse') line(cx - rw / 2, y, cx + rw / 2, y, 'fig-comp-line');
      if (n.variable) { line(cx - rw / 2, y + rh, cx + rw / 2, y - rh, 'fig-comp-line'); svgArrowHead(g, cx + rw / 2, y - rh, Math.atan2(-2 * rh, rw), 7); }
      break;
    }
    case 'switch': {
      const a = cx - U * 0.35, b = cx + U * 0.35;
      line(x, y, a, y); line(b, y, x + w, y);
      svgEl('circle', { cx: a, cy: y, r: 2.5, class: 'fig-comp-dot' }, g);
      svgEl('circle', { cx: b, cy: y, r: 2.5, class: 'fig-comp-dot' }, g);
      if (n.closed) line(a, y, b, y - 2, 'fig-comp-line');
      else line(a, y, b - 2, y - U * 0.3, 'fig-comp-line');
      break;
    }
    case 'ammeter': meter('A'); break;
    case 'voltmeter': meter('V'); break;
    case 'motor': meter('M'); break;
    case 'meter': meter(figStr(n.letter || '?').slice(0, 2)); break;
    case 'diode':
    case 'led': {
      const s = U * 0.2;
      line(x, y, cx - s, y); line(cx + s, y, x + w, y);
      const backwards = n.direction === 'left';
      const tip = backwards ? cx - s : cx + s, base = backwards ? cx + s : cx - s;
      svgEl('polygon', { points: `${base},${y - s} ${base},${y + s} ${tip},${y}`, class: 'fig-comp' }, g);
      line(tip, y - s, tip, y + s, 'fig-comp-line');
      if (n.type === 'led') {
        [0, 8].forEach(o => {
          line(cx + o - 2, y - s - 2, cx + o + 8, y - s - 12, 'fig-comp-line-thin');
          svgArrowHead(g, cx + o + 8, y - s - 12, -Math.PI / 4, 6);
        });
      }
      break;
    }
    case 'capacitor': {
      line(x, y, cx - 4, y); line(cx + 4, y, x + w, y);
      line(cx - 4, y - 13, cx - 4, y + 13, 'fig-comp-line'); line(cx + 4, y - 13, cx + 4, y + 13, 'fig-comp-line');
      break;
    }
    case 'bell': {
      line(x, y, cx - r, y); line(cx + r, y, x + w, y);
      svgEl('path', { d: `M${cx - r} ${y} A ${r} ${r} 0 0 1 ${cx + r} ${y} Z`, class: 'fig-comp' }, g);
      break;
    }
    default:
      line(x, y, x + w, y);
  }
  let ly = y + U * 0.45 + 4;
  if (n.label) {
    svgLabel(g, cx, ly + 8, figStr(n.label), { anchor: 'middle', size: 12, weight: 700, blank: !!n.blank, maxWidth: w + 20 });
    ly += 18;
  }
  if (n.value) svgLabel(g, cx, ly + 8, figStr(n.value), { anchor: 'middle', size: 11.5, blank: !!n.blankValue, maxWidth: w + 30 });
}

function figDrawCircuit(g, n, x, y) {
  const U = FIG_CIRCUIT_U;
  const size = figCircuitSize(n);
  if (n.type === 'series') {
    let cx = x;
    n.items.forEach((it, i) => {
      const s = figCircuitSize(it);
      figDrawCircuit(g, it, cx, y);
      cx += s.w;
      if (i < n.items.length - 1) {
        svgEl('line', { x1: cx, y1: y, x2: cx + U * 0.4, y2: y, class: 'fig-wire' }, g);
        cx += U * 0.4;
      }
    });
  } else if (n.type === 'parallel') {
    const left = x + U * 0.5 * 0.6, right = x + size.w - U * 0.5 * 0.6;
    svgEl('line', { x1: x, y1: y, x2: left, y2: y, class: 'fig-wire' }, g);
    svgEl('line', { x1: right, y1: y, x2: x + size.w, y2: y, class: 'fig-wire' }, g);
    let by = y;
    let lastY = y;
    n.items.forEach((it, i) => {
      const s = size.branches[i];
      if (i > 0) by += size.branches[i - 1].down + U * 0.3 + s.up;
      const innerW = right - left;
      const bx = left + (innerW - s.w) / 2;
      svgEl('line', { x1: left, y1: by, x2: bx, y2: by, class: 'fig-wire' }, g);
      svgEl('line', { x1: bx + s.w, y1: by, x2: right, y2: by, class: 'fig-wire' }, g);
      figDrawCircuit(g, it, bx, by);
      lastY = by;
    });
    svgEl('line', { x1: left, y1: y, x2: left, y2: lastY, class: 'fig-wire' }, g);
    svgEl('line', { x1: right, y1: y, x2: right, y2: lastY, class: 'fig-wire' }, g);
    if (n.items.length > 1) {
      [left, right].forEach(px => {
        svgEl('circle', { cx: px, cy: y, r: 3, class: 'fig-comp-dot' }, g);
        svgEl('circle', { cx: px, cy: lastY, r: 3, class: 'fig-comp-dot' }, g);
      });
    }
  } else {
    figDrawCircuitPart(g, n, x, y, size.w);
  }
}

function renderCircuitFigure(spec, ctx) {
  const svg = ctx.svg;
  const U = FIG_CIRCUIT_U;
  const root = figCircuitNorm(spec.circuit || { type: 'series', items: spec.items || [] });
  const items = root.type === 'series' ? root.items : [root];
  if (!items.length) throw new Error('Schaltplan ohne Bauteile');
  // Spannungsquelle auf die untere Leitung, alles andere oben
  const srcIdx = items.findIndex(it => ['battery', 'source', 'ac'].includes(it.type));
  const bottomPart = spec.closed === false ? null : (srcIdx >= 0 ? items[srcIdx] : null);
  const topItems = { type: 'series', items: items.filter((_, i) => i !== srcIdx || !bottomPart) };
  const ts = figCircuitSize(topItems);
  const bs = bottomPart ? figCircuitSize(bottomPart) : { w: 0, up: U * 0.5, down: U * 0.5 };
  const innerW = Math.max(ts.w, bs.w + U * 2);
  const scale = Math.min(1, (FIG_W - 40) / innerW);
  const g = svgEl('g', { transform: `translate(${(FIG_W - innerW * scale) / 2} 0) scale(${scale})` }, svg);
  const yTop = ts.up + 8;
  const yBot = yTop + ts.down + U * 0.6 + bs.up;
  const tx = (innerW - ts.w) / 2;
  figDrawCircuit(g, topItems, tx, yTop);
  // seitliche Leitungen und Rückleitung
  const wire = (x1, y1, x2, y2) => svgEl('line', { x1, y1, x2, y2, class: 'fig-wire' }, g);
  wire(0, yTop, tx, yTop); wire(tx + ts.w, yTop, innerW, yTop);
  wire(0, yTop, 0, yBot); wire(innerW, yTop, innerW, yBot);
  if (bottomPart) {
    const bx = (innerW - bs.w) / 2;
    wire(0, yBot, bx, yBot); wire(bx + bs.w, yBot, innerW, yBot);
    figDrawCircuitPart(g, bottomPart, bx, yBot, bs.w);
  } else {
    wire(0, yBot, innerW, yBot);
  }
  return { height: (yBot + bs.down + 10) * scale };
}

/* ---------- Beschriftete Skizzen (Vorlagenbibliothek) ---------- */
/* Jede Vorlage zeichnet in ein Feld von 320 x 260 und nennt Ankerpunkte für Beschriftungen. */

const FIG_SKETCH_W = 320, FIG_SKETCH_H = 260;

function sk(g, tag, attrs, cls) {
  return svgEl(tag, { ...attrs, class: cls || 'fig-sk' }, g);
}

const FIG_SKETCHES = {
  pflanzenzelle: {
    label: 'Pflanzenzelle',
    draw(g) {
      sk(g, 'rect', { x: 20, y: 20, width: 280, height: 220, rx: 14 }, 'fig-sk fig-sk-wall');
      sk(g, 'rect', { x: 30, y: 30, width: 260, height: 200, rx: 10 }, 'fig-sk-membrane');
      sk(g, 'rect', { x: 120, y: 55, width: 150, height: 150, rx: 40 }, 'fig-sk fig-sk-vacuole');
      sk(g, 'circle', { cx: 78, cy: 92, r: 30 }, 'fig-sk fig-sk-nucleus');
      sk(g, 'circle', { cx: 84, cy: 86, r: 9 }, 'fig-sk fig-sk-dark');
      [[62, 175, 0], [95, 200, 20], [215, 40, -5], [270, 140, 85], [50, 140, 70]].forEach(([x, y, a]) => {
        const c = svgEl('g', { transform: `rotate(${a} ${x} ${y})` }, g);
        sk(c, 'ellipse', { cx: x, cy: y, rx: 16, ry: 8 }, 'fig-sk fig-sk-chloro');
        [-7, -2, 3, 8].forEach(o => sk(c, 'line', { x1: x + o, y1: y - 5, x2: x + o, y2: y + 5 }, 'fig-sk-thin'));
      });
      [[105, 140], [190, 222]].forEach(([x, y]) => {
        sk(g, 'ellipse', { cx: x, cy: y, rx: 11, ry: 6 }, 'fig-sk fig-sk-mito');
        sk(g, 'path', { d: `M${x - 8} ${y} q 2 -5 4 0 t 4 0 t 4 0 t 4 0` }, 'fig-sk-thin');
      });
    },
    parts: {
      zellwand: { x: 22, y: 200, name: 'Zellwand' }, zellmembran: { x: 31, y: 60, name: 'Zellmembran' },
      vakuole: { x: 210, y: 130, name: 'Vakuole' }, zellkern: { x: 70, y: 105, name: 'Zellkern' },
      kernkoerperchen: { x: 84, y: 86, name: 'Kernkörperchen' }, chloroplast: { x: 215, y: 40, name: 'Chloroplast' },
      mitochondrium: { x: 105, y: 140, name: 'Mitochondrium' }, zellplasma: { x: 160, y: 222, name: 'Zellplasma (Cytoplasma)' }
    }
  },
  tierzelle: {
    label: 'Tierzelle',
    draw(g) {
      sk(g, 'path', { d: 'M160 22 C 250 18 305 80 296 140 C 290 205 230 245 155 238 C 80 232 22 195 26 128 C 30 62 85 25 160 22 Z' }, 'fig-sk fig-sk-cell');
      sk(g, 'circle', { cx: 160, cy: 128, r: 38 }, 'fig-sk fig-sk-nucleus');
      sk(g, 'circle', { cx: 168, cy: 120, r: 11 }, 'fig-sk fig-sk-dark');
      [[85, 90, 20], [235, 170, -30], [110, 195, 10]].forEach(([x, y, a]) => {
        const c = svgEl('g', { transform: `rotate(${a} ${x} ${y})` }, g);
        sk(c, 'ellipse', { cx: x, cy: y, rx: 17, ry: 9 }, 'fig-sk fig-sk-mito');
        sk(c, 'path', { d: `M${x - 13} ${y} q 2.5 -6 5 0 t 5 0 t 5 0 t 5 0 t 5 0` }, 'fig-sk-thin');
      });
      [0, 9, 18].forEach(o => sk(g, 'path', { d: `M${215 + o * 0.3} ${70 + o} q 25 -6 40 8` }, 'fig-sk-er'));
      [[70, 140], [80, 150], [205, 105], [195, 210], [140, 70], [250, 120], [60, 120]].forEach(([x, y]) => sk(g, 'circle', { cx: x, cy: y, r: 2.4 }, 'fig-sk-dark'));
    },
    parts: {
      zellmembran: { x: 296, y: 140, name: 'Zellmembran' }, zellkern: { x: 140, y: 150, name: 'Zellkern' },
      kernkoerperchen: { x: 168, y: 120, name: 'Kernkörperchen' }, mitochondrium: { x: 85, y: 90, name: 'Mitochondrium' },
      zellplasma: { x: 200, y: 200, name: 'Zellplasma (Cytoplasma)' }, er: { x: 240, y: 78, name: 'Endoplasmatisches Retikulum' },
      ribosom: { x: 60, y: 120, name: 'Ribosom' }
    }
  },
  bluete: {
    label: 'Blüte (Längsschnitt)',
    draw(g) {
      sk(g, 'path', { d: 'M160 258 L160 205' }, 'fig-sk-stem');
      sk(g, 'path', { d: 'M130 205 Q160 222 190 205 Q185 185 160 180 Q135 185 130 205 Z' }, 'fig-sk fig-sk-receptacle');
      sk(g, 'path', { d: 'M132 200 Q100 205 92 188 Q118 186 138 192 Z' }, 'fig-sk fig-sk-sepal');
      sk(g, 'path', { d: 'M188 200 Q220 205 228 188 Q202 186 182 192 Z' }, 'fig-sk fig-sk-sepal');
      sk(g, 'path', { d: 'M138 192 C 80 170 40 110 55 60 C 85 90 120 140 145 185 Z' }, 'fig-sk fig-sk-petal');
      sk(g, 'path', { d: 'M182 192 C 240 170 280 110 265 60 C 235 90 200 140 175 185 Z' }, 'fig-sk fig-sk-petal');
      sk(g, 'path', { d: 'M145 190 Q140 165 150 150 Q160 140 170 150 Q180 165 175 190 Z' }, 'fig-sk fig-sk-ovary');
      [[155, 172], [165, 172], [160, 160]].forEach(([x, y]) => sk(g, 'ellipse', { cx: x, cy: y, rx: 4, ry: 5.5 }, 'fig-sk fig-sk-ovule'));
      sk(g, 'path', { d: 'M160 150 L160 75' }, 'fig-sk-style');
      sk(g, 'ellipse', { cx: 160, cy: 70, rx: 12, ry: 6 }, 'fig-sk fig-sk-dark');
      [[-1, 125], [1, 125], [-1, 100], [1, 100]].forEach(([dir, len], i) => {
        const bx = 160 + dir * 12, ex = 160 + dir * (i < 2 ? 55 : 35), ey = 185 - len + (i < 2 ? 15 : 0);
        sk(g, 'path', { d: `M${bx} 188 Q${(bx + ex) / 2 + dir * 8} ${(188 + ey) / 2} ${ex} ${ey}` }, 'fig-sk-filament');
        sk(g, 'ellipse', { cx: ex, cy: ey - 6, rx: 5, ry: 9 }, 'fig-sk fig-sk-anther');
      });
    },
    parts: {
      kronblatt: { x: 60, y: 70, name: 'Kronblatt' }, kelchblatt: { x: 100, y: 192, name: 'Kelchblatt' },
      staubbeutel: { x: 215, y: 64, name: 'Staubbeutel' }, staubfaden: { x: 198, y: 120, name: 'Staubfaden' },
      narbe: { x: 160, y: 68, name: 'Narbe' }, griffel: { x: 160, y: 112, name: 'Griffel' },
      fruchtknoten: { x: 172, y: 175, name: 'Fruchtknoten' }, samenanlage: { x: 155, y: 172, name: 'Samenanlage' },
      bluetenboden: { x: 160, y: 205, name: 'Blütenboden' }, stempel: { x: 165, y: 140, name: 'Stempel' }
    }
  },
  auge: {
    label: 'Auge (Querschnitt)',
    draw(g) {
      sk(g, 'circle', { cx: 165, cy: 130, r: 100 }, 'fig-sk fig-sk-sclera');
      sk(g, 'circle', { cx: 165, cy: 130, r: 92 }, 'fig-sk-retina');
      sk(g, 'path', { d: 'M72 95 Q38 130 72 165' }, 'fig-sk fig-sk-cornea');
      sk(g, 'path', { d: 'M80 88 L80 115 M80 145 L80 172' }, 'fig-sk-iris');
      sk(g, 'ellipse', { cx: 95, cy: 130, rx: 13, ry: 28 }, 'fig-sk fig-sk-lens');
      sk(g, 'path', { d: 'M86 102 L74 78 M86 158 L74 182' }, 'fig-sk-thin');
      sk(g, 'path', { d: 'M262 118 L310 112 L310 148 L262 142 Z' }, 'fig-sk fig-sk-nerve');
      sk(g, 'circle', { cx: 256, cy: 130, r: 5 }, 'fig-sk-dark');
      sk(g, 'circle', { cx: 255, cy: 98, r: 4 }, 'fig-sk fig-sk-yellow');
      sk(g, 'path', { d: 'M65 130 L250 98' }, 'fig-sk-ray');
    },
    parts: {
      hornhaut: { x: 50, y: 130, name: 'Hornhaut' }, iris: { x: 80, y: 100, name: 'Regenbogenhaut (Iris)' },
      pupille: { x: 80, y: 130, name: 'Pupille' }, linse: { x: 95, y: 145, name: 'Linse' },
      ziliarmuskel: { x: 76, y: 180, name: 'Ziliarmuskel' }, glaskoerper: { x: 170, y: 160, name: 'Glaskörper' },
      netzhaut: { x: 165, y: 38, name: 'Netzhaut' }, lederhaut: { x: 165, y: 230, name: 'Lederhaut' },
      gelber_fleck: { x: 255, y: 98, name: 'Gelber Fleck' }, blinder_fleck: { x: 256, y: 130, name: 'Blinder Fleck' },
      sehnerv: { x: 300, y: 130, name: 'Sehnerv' }
    }
  },
  herz: {
    label: 'Herz (schematisch, Ansicht von vorn)',
    draw(g) {
      sk(g, 'path', { d: 'M160 238 C 95 200 45 160 48 110 C 50 75 75 58 105 60 L 215 60 C 245 58 272 75 272 110 C 275 160 225 200 160 238 Z' }, 'fig-sk fig-sk-heart');
      sk(g, 'path', { d: 'M160 60 L160 232' }, 'fig-sk-wall-line');
      sk(g, 'path', { d: 'M52 122 L268 122' }, 'fig-sk-wall-line');
      [[105, 122], [215, 122]].forEach(([x, y]) => { sk(g, 'path', { d: `M${x - 18} ${y} l 18 14 l 18 -14` }, 'fig-sk-valve'); });
      sk(g, 'path', { d: 'M130 60 C 130 20 175 10 200 25 L 245 25 L 245 42 L 205 42 C 185 32 165 40 165 60' }, 'fig-sk fig-sk-artery');
      sk(g, 'path', { d: 'M75 22 L 95 22 L 95 64 L 75 64 Z' }, 'fig-sk fig-sk-vein');
      sk(g, 'path', { d: 'M110 30 L 128 30 L 128 60 L 110 60 Z' }, 'fig-sk fig-sk-artery2');
      sk(g, 'path', { d: 'M232 60 L 232 45 L 275 45 L 275 60' }, 'fig-sk fig-sk-vein2');
    },
    parts: {
      rechter_vorhof: { x: 105, y: 95, name: 'Rechter Vorhof' }, linker_vorhof: { x: 215, y: 95, name: 'Linker Vorhof' },
      rechte_kammer: { x: 110, y: 165, name: 'Rechte Herzkammer' }, linke_kammer: { x: 210, y: 165, name: 'Linke Herzkammer' },
      herzscheidewand: { x: 160, y: 190, name: 'Herzscheidewand' }, segelklappe: { x: 105, y: 128, name: 'Segelklappe' },
      aorta: { x: 225, y: 33, name: 'Aorta (Körperschlagader)' }, hohlvene: { x: 85, y: 35, name: 'Hohlvene' },
      lungenarterie: { x: 119, y: 40, name: 'Lungenarterie' }, lungenvene: { x: 260, y: 52, name: 'Lungenvene' }
    }
  },
  blatt: {
    label: 'Laubblatt (Querschnitt)',
    box: [0, 30, 320, 185],
    draw(g) {
      sk(g, 'rect', { x: 10, y: 40, width: 300, height: 6 }, 'fig-sk fig-sk-cuticle');
      for (let i = 0; i < 15; i++) sk(g, 'rect', { x: 10 + i * 20, y: 46, width: 20, height: 16 }, 'fig-sk fig-sk-epi');
      for (let i = 0; i < 25; i++) {
        sk(g, 'rect', { x: 11 + i * 12, y: 64, width: 11, height: 48, rx: 5 }, 'fig-sk fig-sk-palisade');
        [76, 92].forEach(yy => sk(g, 'circle', { cx: 16.5 + i * 12, cy: yy, r: 2.5 }, 'fig-sk-chloro-dot'));
      }
      [[30, 135], [65, 128], [100, 145], [205, 130], [240, 142], [280, 128], [50, 165], [215, 168], [270, 165]].forEach(([x, y]) => sk(g, 'ellipse', { cx: x, cy: y, rx: 15, ry: 11 }, 'fig-sk fig-sk-spongy'));
      sk(g, 'circle', { cx: 155, cy: 150, r: 28 }, 'fig-sk fig-sk-bundle');
      sk(g, 'circle', { cx: 155, cy: 140, r: 12 }, 'fig-sk fig-sk-xylem');
      for (let i = 0; i < 15; i++) {
        if (i === 7) continue;
        sk(g, 'rect', { x: 10 + i * 20, y: 186, width: 20, height: 14 }, 'fig-sk fig-sk-epi');
      }
      sk(g, 'path', { d: 'M150 186 Q 160 178 170 186 L 170 200 Q 160 192 150 200 Z' }, 'fig-sk fig-sk-guard');
      sk(g, 'rect', { x: 10, y: 200, width: 300, height: 5 }, 'fig-sk fig-sk-cuticle');
    },
    parts: {
      kutikula: { x: 290, y: 43, name: 'Kutikula (Wachsschicht)' }, obere_epidermis: { x: 290, y: 54, name: 'Obere Epidermis' },
      palisadengewebe: { x: 290, y: 88, name: 'Palisadengewebe' }, schwammgewebe: { x: 280, y: 128, name: 'Schwammgewebe' },
      leitbuendel: { x: 155, y: 165, name: 'Leitbündel' }, untere_epidermis: { x: 290, y: 193, name: 'Untere Epidermis' },
      spaltoeffnung: { x: 160, y: 195, name: 'Spaltöffnung' }, chloroplast: { x: 16.5, y: 76, name: 'Chloroplast' }
    }
  },
  nervenzelle: {
    label: 'Nervenzelle',
    box: [0, 75, 320, 110],
    draw(g) {
      sk(g, 'circle', { cx: 60, cy: 130, r: 26 }, 'fig-sk fig-sk-cell');
      sk(g, 'circle', { cx: 58, cy: 130, r: 9 }, 'fig-sk fig-sk-nucleus');
      [[-150, 40], [-100, 35], [150, 40], [110, 38], [-200, 30], [200, 30]].forEach(([a, len]) => {
        const rad = a * Math.PI / 180;
        const x1 = 60 + 25 * Math.cos(rad), y1 = 130 + 25 * Math.sin(rad);
        const x2 = 60 + (25 + len) * Math.cos(rad), y2 = 130 + (25 + len) * Math.sin(rad);
        sk(g, 'path', { d: `M${x1} ${y1} L${x2} ${y2} M${x2} ${y2} l ${12 * Math.cos(rad + 0.6)} ${12 * Math.sin(rad + 0.6)} M${x2} ${y2} l ${12 * Math.cos(rad - 0.6)} ${12 * Math.sin(rad - 0.6)}` }, 'fig-sk-dendrite');
      });
      sk(g, 'path', { d: 'M86 130 L 270 130' }, 'fig-sk-axon');
      [100, 145, 190, 235].forEach(x => sk(g, 'rect', { x, y: 121, width: 36, height: 18, rx: 9 }, 'fig-sk fig-sk-myelin'));
      [[270, 130, 290, 105], [270, 130, 296, 130], [270, 130, 290, 155]].forEach(([x1, y1, x2, y2]) => {
        sk(g, 'path', { d: `M${x1} ${y1} L${x2} ${y2}` }, 'fig-sk-axon');
        sk(g, 'circle', { cx: x2 + 4, cy: y2, r: 5 }, 'fig-sk fig-sk-dark');
      });
    },
    parts: {
      zellkoerper: { x: 60, y: 150, name: 'Zellkörper' }, zellkern: { x: 58, y: 130, name: 'Zellkern' },
      dendrit: { x: 30, y: 90, name: 'Dendrit' }, axon: { x: 140, y: 130, name: 'Axon (Neurit)' },
      myelinscheide: { x: 118, y: 121, name: 'Myelinscheide' }, schnuerring: { x: 140, y: 139, name: 'Ranvier-Schnürring' },
      endknoepfchen: { x: 300, y: 130, name: 'Endknöpfchen (Synapse)' }
    }
  }
};

function renderSketchFigure(spec, ctx) {
  const key = figStr(spec.template).toLowerCase().replace(/[^a-zäöüß_]/g, '').replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue');
  const tpl = FIG_SKETCHES[key];
  if (!tpl) throw new Error(`Unbekannte Skizze „${spec.template}". Verfügbar: ${Object.keys(FIG_SKETCHES).join(', ')}`);
  const svg = ctx.svg;
  const box = tpl.box || [0, 0, FIG_SKETCH_W, FIG_SKETCH_H];
  const scale = 1.25;
  const sw = box[2] * scale, sh = box[3] * scale;
  const ox = (FIG_W - sw) / 2, oy = 6 + Math.max(0, (60 - sh) / 2);
  const g = svgEl('g', { transform: `translate(${ox - box[0] * scale} ${oy - box[1] * scale}) scale(${scale})` }, svg);
  tpl.draw(g);

  let labels = figArr(spec.labels).map(l => {
    const pkey = figStr(l?.part).toLowerCase().replace(/[^a-z_äöüß]/g, '_').replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue');
    const part = tpl.parts[pkey] || Object.values(tpl.parts).find(p => p.name.toLowerCase().startsWith(figStr(l?.part).toLowerCase()));
    return part ? { part, text: figStr(l?.text) || part.name, blank: !!l?.blank, number: figStr(l?.mark) } : null;
  }).filter(Boolean);
  if (!labels.length && spec.labels === undefined) labels = Object.values(tpl.parts).map(p => ({ part: p, text: p.name, blank: false }));

  // Beschriftungen links und rechts, nach Höhe sortiert, mit Hinweislinien
  const pos = labels.map(l => ({ ...l, ax: ox + (l.part.x - box[0]) * scale, ay: oy + (l.part.y - box[1]) * scale }));
  const midX = FIG_W / 2;
  const sides = { left: pos.filter(p => p.ax < midX).sort((a, b) => a.ay - b.ay), right: pos.filter(p => p.ax >= midX).sort((a, b) => a.ay - b.ay) };
  // zu volle Seite ausgleichen
  while (sides.left.length > sides.right.length + 2) sides.right.push(sides.left.splice(sides.left.findIndex(p => p.ax === Math.max(...sides.left.map(q => q.ax))), 1)[0]);
  while (sides.right.length > sides.left.length + 2) sides.left.push(sides.right.splice(sides.right.findIndex(p => p.ax === Math.min(...sides.right.map(q => q.ax))), 1)[0]);
  ['left', 'right'].forEach(side => sides[side].sort((a, b) => a.ay - b.ay));
  const colW = ox - 14;
  const lineH = 22;
  const labelH = (p) => figWrap(p.number ? p.number + ' ' + p.text : p.text, colW, 12.5).length * 15 + 7;
  let maxBottom = oy + sh;
  ['left', 'right'].forEach(side => {
    const list = sides[side];
    // gleichmäßig über die Höhe verteilen, möglichst nah am Ankerpunkt
    let lastBottom = oy - 4;
    const ys = list.map(p => { const y = Math.max(p.ay, lastBottom + 11); lastBottom = y + labelH(p) - 11; return y; });
    const limit = oy + sh - 6;
    if (ys.length && lastBottom > limit) {
      for (let i = ys.length - 1, next = limit; i >= 0; i--) { ys[i] = Math.min(ys[i], next - (labelH(list[i]) - 11)); next = ys[i] - 11; }
      if (ys[0] < oy) { let lb = oy - 4; ys.forEach((y, i) => { ys[i] = Math.max(y, lb + 11); lb = ys[i] + labelH(list[i]) - 11; }); }
    }
    list.forEach((p, i) => {
      const y = ys[i];
      const tx = side === 'left' ? ox - 10 : ox + sw + 10;
      const lineEnd = side === 'left' ? ox - 6 : ox + sw + 6;
      svgEl('polyline', { points: `${p.ax},${p.ay} ${lineEnd},${y} ${side === 'left' ? lineEnd - 2 : lineEnd + 2},${y}`, class: 'fig-leader-solid' }, svg);
      svgEl('circle', { cx: p.ax, cy: p.ay, r: 2.2, class: 'fig-anchor' }, svg);
      const text = p.number ? p.number + (p.blank ? '' : ' ' + p.text) : p.text;
      if (p.number && p.blank) {
        svgText(svg, tx, y + 4, p.number, { anchor: side === 'left' ? 'end' : 'start', size: 12.5, weight: 700 });
        const ntx = side === 'left' ? tx - figTextWidth(p.number + ' ', 12.5) : tx + figTextWidth(p.number + ' ', 12.5);
        svgLabel(svg, ntx, y + 4, p.text, { anchor: side === 'left' ? 'end' : 'start', size: 12.5, blank: true, maxWidth: colW - 20 });
      } else {
        svgLabel(svg, tx, y + 4, text, { anchor: side === 'left' ? 'end' : 'start', size: 12.5, blank: p.blank, maxWidth: colW });
      }
      maxBottom = Math.max(maxBottom, y + labelH(p));
    });
  });
  return { height: maxBottom + 6 };
}

/* ---------- Freie KI-Skizze: SVG streng gefiltert neu aufgebaut ---------- */

const FIG_FREE_TAGS = new Set(['svg', 'g', 'path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'text', 'tspan']);
const FIG_FREE_ATTRS = new Set(['d', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points',
  'transform', 'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-size',
  'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'opacity', 'fill-opacity', 'stroke-opacity', 'dx', 'dy']);
const FIG_FREE_CLASSES = new Set(['blank', 'solution']);

function figSafeAttrValue(name, value) {
  const v = String(value).trim();
  if (v.length > 20000 || /url\s*\(|javascript:|expression|[<>"`\\]|&#/i.test(v)) return null;
  if (name === 'fill' || name === 'stroke') {
    return /^(none|currentColor|#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\))$/i.test(v) ? v : null;
  }
  if (name === 'transform') return /^[\w\s().,\-+e]*$/i.test(v) && /^((translate|scale|rotate|matrix|skewX|skewY)\s*\([^()]*\)\s*,?\s*)*$/.test(v) ? v : null;
  if (name === 'd' || name === 'points') return /^[\d\s.,\-+eMmLlHhVvCcSsQqTtAaZz]*$/.test(v) ? v : null;
  if (['text-anchor', 'dominant-baseline', 'stroke-linecap', 'stroke-linejoin', 'font-weight', 'font-style'].includes(name)) return /^[a-z0-9-]{1,20}$/i.test(v) ? v : null;
  if (name === 'stroke-dasharray') return /^[\d\s.,]*$/.test(v) ? v : null;
  return /^-?[\d.]+(e-?\d+)?(px|%)?$/i.test(v) ? v : null;
}

function renderFreeSketchFigure(spec, ctx) {
  const src = figStr(spec.svg);
  if (!src.trim()) throw new Error('Leere KI-Skizze');
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('KI-Skizze ist kein gültiges SVG');
  const vb = (root.getAttribute('viewBox') || `0 0 ${figToNumber(root.getAttribute('width'), 400)} ${figToNumber(root.getAttribute('height'), 300)}`).split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0) throw new Error('KI-Skizze ohne gültige Größe');
  let count = 0;
  const copy = (node, parent) => {
    node.childNodes.forEach(child => {
      if (count > 3000) return;
      if (child.nodeType === 3) {
        const tag = parent.nodeName.toLowerCase();
        if ((tag === 'text' || tag === 'tspan') && child.textContent.trim()) parent.appendChild(document.createTextNode(child.textContent.slice(0, 200)));
        return;
      }
      if (child.nodeType !== 1) return;
      const tag = child.nodeName.toLowerCase();
      if (!FIG_FREE_TAGS.has(tag) || tag === 'svg') return;
      count++;
      const el = document.createElementNS(FIG_NS, tag);
      Array.from(child.attributes).forEach(a => {
        const name = a.name.toLowerCase();
        if (name === 'class') {
          const cls = a.value.split(/\s+/).filter(c => FIG_FREE_CLASSES.has(c));
          if (cls.includes('solution')) el.setAttribute('class', 'fig-sol');
          if (cls.includes('blank') && (tag === 'text' || tag === 'tspan')) el.setAttribute('class', 'fig-sol fig-sol-text');
          return;
        }
        if (!FIG_FREE_ATTRS.has(name)) return;
        const v = figSafeAttrValue(name, a.value);
        if (v !== null) el.setAttribute(name, v);
      });
      parent.appendChild(el);
      // Lücke: unter dem Lösungstext eine Linie fürs Schülerblatt
      if ((tag === 'text') && /\bblank\b/.test(child.getAttribute('class') || '')) {
        const x = figToNumber(child.getAttribute('x'), 0), y = figToNumber(child.getAttribute('y'), 0);
        const size = figToNumber(child.getAttribute('font-size'), 14);
        const w = Math.max(60, figTextWidth(child.textContent, size));
        const anchor = child.getAttribute('text-anchor');
        const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
        const line = document.createElementNS(FIG_NS, 'line');
        [['x1', x0], ['x2', x0 + w], ['y1', y + 3], ['y2', y + 3], ['class', 'fig-blank-line fig-stu']].forEach(([k, val]) => line.setAttribute(k, val));
        parent.appendChild(line);
      }
      copy(child, el);
    });
  };
  const nested = svgEl('svg', { x: 0, y: 0, width: FIG_W, height: 10, viewBox: vb.join(' '), class: 'fig-free', overflow: 'hidden' }, ctx.svg);
  copy(root, nested);
  if (!count) throw new Error('KI-Skizze ist leer');
  const h = FIG_W * vb[3] / vb[2];
  nested.setAttribute('height', h);
  return { height: h, aiSketch: true };
}

/* ---------- Registrierung ---------- */

Object.assign(FIGURE_KINDS, {
  map: { label: 'Karte', render: renderMapFigure, minSize: 'medium' },
  molecule: { label: 'Strukturformel', render: renderMoleculeFigure },
  circuit: { label: 'Schaltplan', render: renderCircuitFigure },
  sketch: { label: 'Beschriftete Skizze', render: renderSketchFigure, minSize: 'medium' },
  freesketch: { label: 'KI-Skizze', render: renderFreeSketchFigure }
});

FIGURE_PROMPT_PARTS.push(`kind "map" (Karte; Erdkunde, Geschichte, Politik): {"region":"world"|"europe"|"central-europe"|"germany"|"mediterranean"|"africa"|"asia"|"middle-east"|"north-america"|"south-america"|"oceania","bbox":[lonMin,latMin,lonMax,latMax] optional statt region,"title":"optional","highlight":[{"ids":["DE","FR"] (ISO-Ländercodes oder deutsche Namen; Bundesländer als "DE-BY" oder "Bayern"),"label":"Legendentext","group":1-5,"names":true|false,"mark":"optional Nummer, z. B. 1","blank":false}],"places":[{"name":"Berlin","lat":52.52,"lon":13.40,"type":"capital"|"city"|"point"|"battle"|"mountain","mark":"optional Nummer statt Name","blank":false}],"routes":[{"points":[{"lat":…,"lon":…},…],"label":"…","legend":"Legendentext","group":1-5,"dashed":false,"solution":false}],"rivers":true oder ["Rhein","Elbe"],"countryNames":false,"scale":true}
  Grenzen sind heutige Grenzen. Für historische Themen: heutige Gebiete markieren und mit Orten/Routen/Beschriftungen arbeiten; erwähne das in caption, wenn es für das Verständnis wichtig ist. Für „Benenne die markierten Länder/Orte" nutze "mark" (Nummern) und schreibe die Lösung in solutionHtml.
kind "molecule" (Chemie: Struktur-/Skelettformeln, auch als Reaktionsgleichung): {"style":"full"|"skeletal","items":[{"smiles":"CCO","label":"Ethanol","formula":"C₂H₅OH","blank":false},{"operator":"+"},{"smiles":"O=O","label":"Sauerstoff"},{"operator":"→"},…]}
  style "full" = Valenzstrichformel mit allen Atomen; dann Wasserstoff explizit im SMILES angeben, z. B. "[H]C([H])([H])O[H]" für Methanol. Freie Elektronenpaare werden nicht gezeichnet.
kind "circuit" (Physik/Technik: Schaltplan mit Schaltzeichen): {"circuit":{"type":"series","items":[{"type":"battery","label":"U = 4,5 V"},{"type":"switch","closed":false,"label":"S"},{"type":"parallel","items":[{"type":"lamp","label":"L1"},{"type":"series","items":[{"type":"lamp","label":"L2"},{"type":"ammeter"}]}]}]}}
  Bauteile: battery, source, ac, lamp, resistor (variable:true), switch (closed), ammeter, voltmeter, motor, led, diode, capacitor, fuse, bell, wire. Jedes Bauteil: "label", "value" (z. B. "100 Ω"), "blank"/"blankValue". Ein Spannungsmessgerät parallel zum Bauteil: {"type":"parallel","items":[{"type":"lamp"},{"type":"voltmeter"}]}. Die Spannungsquelle wird automatisch unten gezeichnet.
kind "sketch" (beschriftete Skizze aus der Vorlagenbibliothek): {"template":"pflanzenzelle"|"tierzelle"|"bluete"|"auge"|"herz"|"blatt"|"nervenzelle","labels":[{"part":"zellkern","text":"Zellkern","blank":true,"mark":"optional Nummer"}]}
  Teile: pflanzenzelle: zellwand, zellmembran, vakuole, zellkern, kernkoerperchen, chloroplast, mitochondrium, zellplasma | tierzelle: zellmembran, zellkern, kernkoerperchen, mitochondrium, zellplasma, er, ribosom | bluete: kronblatt, kelchblatt, staubbeutel, staubfaden, narbe, griffel, fruchtknoten, samenanlage, bluetenboden, stempel | auge: hornhaut, iris, pupille, linse, ziliarmuskel, glaskoerper, netzhaut, lederhaut, gelber_fleck, blinder_fleck, sehnerv | herz: rechter_vorhof, linker_vorhof, rechte_kammer, linke_kammer, herzscheidewand, segelklappe, aorta, hohlvene, lungenarterie, lungenvene | blatt: kutikula, obere_epidermis, palisadengewebe, schwammgewebe, leitbuendel, untere_epidermis, spaltoeffnung, chloroplast | nervenzelle: zellkoerper, zellkern, dendrit, axon, myelinscheide, schnuerring, endknoepfchen
kind "freesketch" (NUR wenn kein anderer Typ passt, z. B. Versuchsaufbau, Kräfteplan, Strahlengang, Geometrie-Konstruktion): {"svg":"<svg viewBox='0 0 600 300'>…</svg>"}
  Nur svg, g, path, line, polyline, polygon, rect, circle, ellipse, text, tspan; Attribute nur Geometrie, fill, stroke, stroke-width, stroke-dasharray, font-size, font-weight, text-anchor, transform. Keine Styles, Bilder, Links, Skripte, Farbverläufe. Schwarz-weiß zeichnen (stroke "#111", fill "none" oder Grautöne), Schrift 14–16, klare einfache Linien, genügend Abstand zwischen Beschriftungen. Lückenbeschriftungen: class="blank" am text-Element (erscheint in der Lösung, im Schülerblatt als Linie). Nur-Lösung-Elemente: class="solution". Die Lehrkraft muss die Skizze prüfen – zeichne nur, was du fachlich sicher richtig darstellen kannst.`);
