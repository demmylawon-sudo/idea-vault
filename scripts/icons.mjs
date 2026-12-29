import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const mark = (pad, bg = true) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  ${bg ? '<rect width="512" height="512" fill="#0B0E0C"/>' : ''}
  <g transform="translate(${pad} ${pad}) scale(${(512 - pad * 2) / 512})">
    <rect x="86" y="86" width="340" height="340" rx="30" fill="none" stroke="#EDE6D4" stroke-width="26"/>
    <rect x="62" y="156" width="34" height="44" rx="6" fill="#EDE6D4"/>
    <rect x="62" y="312" width="34" height="44" rx="6" fill="#EDE6D4"/>
    <circle cx="256" cy="256" r="104" fill="#FF5A1F"/>
    <g stroke="#0B0E0C" stroke-width="18" stroke-linecap="square">
      <line x1="256" y1="168" x2="256" y2="206"/>
      <line x1="256" y1="306" x2="256" y2="344"/>
      <line x1="168" y1="256" x2="206" y2="256"/>
      <line x1="306" y1="256" x2="344" y2="256"/>
    </g>
    <circle cx="256" cy="256" r="34" fill="#0B0E0C"/>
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
