// Renders the app icons from one SVG. Run: npm run icons
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const mark = (pad, bg = true) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  ${bg ? '<rect width="512" height="512" fill="#100E0B"/>' : ''}
  <g transform="translate(${pad} ${pad}) scale(${(512 - pad * 2) / 512})">
    <circle cx="256" cy="256" r="168" fill="none" stroke="#E8A93C" stroke-width="34"/>
    <circle cx="256" cy="256" r="112" fill="#E8A93C"/>
    <g stroke="#100E0B" stroke-width="22" stroke-linecap="round">
      <line x1="256" y1="196" x2="256" y2="316"/>
      <line x1="196" y1="256" x2="316" y2="256"/>
    </g>
    <circle cx="256" cy="256" r="26" fill="#100E0B"/>
    <rect x="243" y="62" width="26" height="40" rx="8" fill="#D9653B"/>
  </g>
</svg>`;

const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <circle cx="48" cy="48" r="34" fill="none" stroke="#fff" stroke-width="8"/>
  <circle cx="48" cy="48" r="20" fill="#fff"/>
</svg>`;

mkdirSync('public/icons', { recursive: true });
const out = [
  ['icon-192.png', 192, mark(36)],
  ['icon-512.png', 512, mark(36)],
  ['icon-maskable-512.png', 512, mark(96)],
  ['apple-touch-icon.png', 180, mark(40)],
  ['badge-96.png', 96, badge],
];
for (const [name, size, svg] of out) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/icons/${name}`);
}
await sharp(Buffer.from(mark(36))).resize(64, 64).png().toFile('public/favicon.png');
console.log('icons done');
