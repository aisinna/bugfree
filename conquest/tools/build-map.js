#!/usr/bin/env node
// Builds conquest/map-data.js from public map packages.
// Usage: node build-map.js <world-atlas dir> <i18n-iso-countries dir>
//   (unpacked npm package folders of world-atlas@2 and i18n-iso-countries@7; only their JSON files are read)
'use strict';
const fs = require('fs');
const path = require('path');

const [atlasDir, i18nDir] = process.argv.slice(2);
if (!i18nDir) { console.error('usage: build-map.js <world-atlas> <i18n-iso-countries>'); process.exit(1); }
const topo = JSON.parse(fs.readFileSync(path.join(atlasDir, 'countries-110m.json'), 'utf8'));
const codes = JSON.parse(fs.readFileSync(path.join(i18nDir, 'codes.json'), 'utf8'));
const ko = JSON.parse(fs.readFileSync(path.join(i18nDir, 'langs/ko.json'), 'utf8')).countries;

const numToA2 = {};
for (const [a2, , num] of codes) numToA2[num] = a2;
const koName = (a2) => { const v = ko[a2]; return Array.isArray(v) ? v[0] : v; };
// Korean names that read better short on a map, and the three areas without an ISO code.
const NAME_FIX = {
  US: '미국', GB: '영국', RU: '러시아', KR: '대한민국', KP: '북한', CD: '콩고민주공화국', CG: '콩고',
  CF: '중앙아프리카', DO: '도미니카공화국', BA: '보스니아', MK: '북마케도니아', AE: '아랍에미리트',
  TL: '동티모르', PS: '팔레스타인', EH: '서사하라', CZ: '체코', TW: '대만', IR: '이란', SY: '시리아',
  LA: '라오스', VN: '베트남', BO: '볼리비아', VE: '베네수엘라', TZ: '탄자니아', MD: '몰도바',
  FK: '포클랜드', CI: '코트디부아르', SZ: '에스와티니', GQ: '적도기니', SS: '남수단', BN: '브루나이',
  TT: '트리니다드토바고', ZW: '짐바브웨', SL: '시에라리온', GW: '기니비사우', TN: '튀니지', PT: '포르투갈',
  ET: '에티오피아', PL: '폴란드', TM: '투르크메니스탄', KG: '키르기스스탄', GE: '조지아', CY: '키프로스',
  PG: '파푸아뉴기니', ZA: '남아공', SA: '사우디', KZ: '카자흐스탄', BY: '벨라루스', PH: '필리핀', BS: '바하마', SB: '솔로몬제도', NC: '뉴칼레도니아', GL: '그린란드', TF: null, AQ: null,
};
const EXTRA = { 'N. Cyprus': ['XN', '북키프로스'], 'Somaliland': ['XS', '소말릴란드'], 'Kosovo': ['XK', '코소보'] };

// Miller cylindrical projection, map width 1000.
const W = 1000;
const LAT_MIN = -56, LAT_MAX = 84;
const miller = (lat) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * Math.PI / 180));
const yTop = miller(LAT_MAX), yBot = miller(LAT_MIN);
const k = W / (2 * Math.PI);
const H = Math.round((yTop - yBot) * k);
const project = ([lon, lat]) => {
  lat = Math.max(LAT_MIN, Math.min(LAT_MAX, lat));
  return [(lon + 180) / 360 * W, (yTop - miller(lat)) * k];
};

// --- Minimal TopoJSON decoding ---
const geoms = topo.objects.countries.geometries;
const [sx, sy] = topo.transform.scale, [tx, ty] = topo.transform.translate;
const arcs = topo.arcs.map((arc) => { let x = 0, y = 0; return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty]; }); });
const arcPts = (i) => (i >= 0 ? arcs[i] : arcs[~i].slice().reverse());
const ringOf = (ids) => { const r = []; ids.forEach((id, n) => { const p = arcPts(id); r.push(...(n ? p.slice(1) : p)); }); return r; };
const polysOf = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);
const fc = { features: geoms.map((g) => ({ id: g.id, properties: g.properties, geometry: { type: 'MultiPolygon', coordinates: polysOf(g).map((p) => p.map(ringOf)) } })) };
// Land neighbours: countries sharing an arc.
const arcOwners = new Map();
geoms.forEach((g, gi) => { for (const p of polysOf(g)) for (const ring of p) for (const id of ring) { const a = id >= 0 ? id : ~id; if (!arcOwners.has(a)) arcOwners.set(a, new Set()); arcOwners.get(a).add(gi); } });
const neighbors = geoms.map(() => new Set());
for (const set of arcOwners.values()) for (const a of set) for (const b of set) if (a !== b) neighbors[a].add(b);
neighbors.forEach((s, i) => { neighbors[i] = [...s]; });

// Label point: interior point farthest from the outline (coarse grid search, then refine).
function polylabel(poly) {
  const outer = poly[0];
  let [x0, y0, x1, y1] = [1e9, 1e9, -1e9, -1e9];
  for (const [x, y] of outer) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const inside = (x, y) => { let c = false; for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const segD = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay; const l = dx * dx + dy * dy; let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  const dist = (x, y) => { let m = Infinity; for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) m = Math.min(m, segD(x, y, r[i][0], r[i][1], r[j][0], r[j][1])); return inside(x, y) ? m : -m; };
  let best = [(x0 + x1) / 2, (y0 + y1) / 2], bd = dist(best[0], best[1]);
  let step = Math.max(x1 - x0, y1 - y0) / 40;
  for (let x = x0; x <= x1; x += step) for (let y = y0; y <= y1; y += step) { const d = dist(x, y); if (d > bd) { bd = d; best = [x, y]; } }
  for (let it = 0; it < 30; it++) {
    step /= 1.5; let moved = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const x = best[0] + dx * step, y = best[1] + dy * step, d = dist(x, y); if (d > bd) { bd = d; best = [x, y]; moved = true; } }
    if (!moved && step < 0.05) break;
  }
  return best;
}

const ME = new Set(['SA', 'YE', 'OM', 'AE', 'QA', 'KW', 'IQ', 'IR', 'SY', 'JO', 'IL', 'PS', 'LB']);
function region(a2, lon, lat) {
  if (a2 === 'RU') return 'asia';
  if (lon < -25) return 'americas';
  if (ME.has(a2)) return 'asia';
  if (lon >= -25 && lon <= 45 && lat > 36) return 'europe';
  if (a2 === 'TR' || a2 === 'CY' || a2 === 'XN' || a2 === 'GE' || a2 === 'AM' || a2 === 'AZ') return 'europe';
  if (lon >= -25 && lon <= 52 && lat <= 38) return 'africa';
  if (a2 === 'MG') return 'africa';
  if (lon > 110 && lat < -5) return 'oceania';
  if (lon < -150 || lon > 160) return 'oceania';
  return 'asia';
}

const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };
const r1 = (v) => Math.round(v * 10) / 10;

const out = [];
const keepIdx = [];
fc.features.forEach((f, i) => {
  const name = f.properties.name;
  let a2 = numToA2[f.id];
  let kn;
  if (!f.id && EXTRA[name]) [a2, kn] = EXTRA[name];
  if (!a2) { console.warn('no code', f.id, name); return; }
  if (a2 === 'AQ' || a2 === 'TF') return;
  kn = kn || (a2 in NAME_FIX ? NAME_FIX[a2] : koName(a2)) || name;
  let polys = f.geometry.coordinates;
  // Rings crossing the antimeridian (Fiji, Chukotka): keep them contiguous on the east side.
  polys = polys.map((p) => p.map((ring) => {
    const lons = ring.map((q) => q[0]);
    return Math.max(...lons) - Math.min(...lons) > 180 ? ring.map(([x, y]) => [x < 0 ? x + 360 : x, y]) : ring;
  }));
  // French Guiana would make France border Brazil; leave only metropolitan France (plus Corsica).
  if (a2 === 'FR') polys = polys.filter((p) => p[0][0][0] > -30);
  const rings = [];
  let best = null, bestA = 0, area = 0;
  for (const poly of polys) {
    const pr = poly.map((ring) => ring.map(project));
    const a = Math.abs(ringArea(pr[0])) - pr.slice(1).reduce((s, r) => s + Math.abs(ringArea(r)), 0);
    area += a;
    if (a > bestA) { bestA = a; best = pr; }
    for (const r of pr) rings.push(r);
  }
  const lp = polylabel(best);
  // lon/lat of label point for region assignment
  const lon = lp[0] / W * 360 - 180;
  const lat = (Math.atan(Math.exp((yTop - lp[1] / k) / 1.25)) - Math.PI / 4) / 0.4 * 180 / Math.PI;
  const d = rings.map((r) => 'M' + r.map((p) => r1(p[0]) + ',' + r1(p[1])).join('L') + 'Z').join('');
  keepIdx.push(i);
  out.push({ i, code: a2, name: kn, en: name, d, rings, x: r1(lp[0]), y: r1(lp[1]), area, region: region(a2, lon, lat) });
});

// Boundary distance between countries (vertex-to-vertex, good enough at this scale).
const bbox = (rings) => { let a = [1e9, 1e9, -1e9, -1e9]; for (const r of rings) for (const [x, y] of r) { if (x < a[0]) a[0] = x; if (y < a[1]) a[1] = y; if (x > a[2]) a[2] = x; if (y > a[3]) a[3] = y; } return a; };
out.forEach((c) => { c.bb = bbox(c.rings); c.pts = c.rings.flat(); });
const LIM = 120;
const idxOf = new Map(out.map((c, j) => [c.i, j]));
out.forEach((c, a) => {
  const near = [];
  out.forEach((o, b) => {
    if (a === b) return;
    // The map wraps east-west like a globe: also measure across the date line (o shifted by ±W).
    let best = null;
    for (const off of [0, W, -W]) {
      const dx = Math.max(0, o.bb[0] + off - c.bb[2], c.bb[0] - o.bb[2] - off);
      const dy = Math.max(0, o.bb[1] - c.bb[3], c.bb[1] - o.bb[3]);
      if (Math.hypot(dx, dy) > LIM) continue;
      let m = Infinity, pp = null, qq = null;
      for (const p of c.pts) for (const q of o.pts) { const dd = (p[0] - q[0] - off) ** 2 + (p[1] - q[1]) ** 2; if (dd < m) { m = dd; pp = p; qq = [q[0] + off, q[1]]; } }
      m = Math.sqrt(m);
      if (m <= LIM && (!best || m < best.m)) best = { m, pp, qq, off };
    }
    if (!best) return;
    const { m, pp, qq, off } = best;
    // Short sea gaps keep the two closest coast points (in c's frame) so the map can draw the crossing;
    // entries that only exist across the date line are flagged with a trailing 1.
    if (off) near.push([b, r1(m), r1(pp[0]), r1(pp[1]), r1(qq[0]), r1(qq[1]), 1]);
    else near.push(m > 0.5 && m <= 40 ? [b, r1(m), r1(pp[0]), r1(pp[1]), r1(qq[0]), r1(qq[1])] : [b, r1(m)]);
  });
  near.sort((u, v) => u[1] - v[1]);
  const touching = new Set(near.filter((q) => q[1] < 0.5).map((q) => q[0]));
  c.land = (neighbors[c.i] || []).map((n) => idxOf.get(n)).filter((n) => n !== undefined && touching.has(n));
  c.near = near.slice(0, 16);
});

// Size tier by area rank: 1 small … 4 huge
const sorted = out.map((c) => c.area).sort((u, v) => u - v);
const pct = (a) => sorted.indexOf(a) / (sorted.length - 1);
out.forEach((c) => { const p = pct(c.area); c.tier = p > 0.93 ? 4 : p > 0.7 ? 3 : p > 0.35 ? 2 : 1; });

const data = {
  w: W, h: H,
  countries: out.map((c) => ({ code: c.code, name: c.name, en: c.en, d: c.d, x: c.x, y: c.y, tier: c.tier, region: c.region, land: c.land, near: c.near })),
};
const dest = path.resolve(__dirname, '..', 'map-data.js');
fs.writeFileSync(dest,
  '// Generated by tools/build-map.js from world-atlas (Natural Earth, public domain) and i18n-iso-countries (MIT).\n' +
  'window.MAP_DATA = ' + JSON.stringify(data) + ';\n');
console.log('wrote', dest, out.length, 'countries', 'size', fs.statSync(dest).size, 'H', H);
const byR = {}; out.forEach((c) => { (byR[c.region] = byR[c.region] || []).push(c.name); });
for (const r in byR) console.log(r, byR[r].length, byR[r].join(' '));
