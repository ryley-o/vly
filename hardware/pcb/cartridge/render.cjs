// Rasterise the KiCad SVG previews with the pre-installed Chromium.
// usage: node render.js in.svg out.png [widthPx]
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [inp, out, w] = [process.argv[2], process.argv[3], Number(process.argv[4] || 1400)];
  const svg = fs.readFileSync(inp, 'utf8');
  const m = svg.match(/viewBox="([\d.\-\s]+)"/) || [];
  const vb = (m[1] || '0 0 100 100').trim().split(/\s+/).map(Number);
  const h = Math.round(w * vb[3] / vb[2]);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<body style="margin:0;background:#1d2a1d"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" style="width:${w}px;height:${h}px"></body>`);
  await p.screenshot({ path: out });
  await b.close();
})();
