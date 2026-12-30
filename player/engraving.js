// A family of closed curves around a twisted ring. Rendered as paths so it stays
// sharp in the library, the preview and a UHD capture. No random or wall clock state.
export function engraving(title, id, colour = true) {
  const seed = [...title].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 0);
  const phase = (seed % 100) * 0.06283;
  const { sin, cos, PI } = Math;
  const curves = [];
  const pts = [];
  const f = x => x.toFixed(1);
  for (let i = 0; i < 84; i++) {
    const v = i * PI / 42;
    const line = [];
    for (let j = 0; j < 160; j++) {
      const u = j * PI / 80;
      const a = 3 * u + phase;
      const radius = 287 + 65 * cos(a) + 98 * cos(v + 2 * u) + 28 * sin(v - u);
      const x = radius * cos(u);
      const y = radius * sin(u);
      const z = 151 * sin(a) + 90 * sin(v + 2 * u);
      const xy = [f(x + 0.18 * y), f(0.73 * y - 0.68 * z - 0.24 * x)];
      line.push(xy.join(','));
      if (i % 7 === 0 && j % 16 === 0) pts.push(`<circle cx="${xy[0]}" cy="${xy[1]}" r="${i % 3 ? 1.6 : 2.8}"/>`);
    }
    curves.push(`<path d="M${line.join(' ')}Z" opacity="${i % 7 ? '.50' : '.94'}"/>`);
  }
  const paint = colour ? `url(#${id})` : 'currentColor';
  return `<svg class="engraving" viewBox="-500 -500 1000 1000" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1=".15" x2="1" y2=".8">
      <stop stop-color="#64ebff"/><stop offset=".38" stop-color="#8398ff"/><stop offset=".65" stop-color="#ce97ff"/><stop offset=".86" stop-color="#ff98b8"/><stop offset="1" stop-color="#ffc27d"/>
    </linearGradient></defs>
    <g class="lines"><g stroke="${paint}" fill="none" stroke-width="1.35" stroke-linejoin="round">${curves.join('')}</g>
    <g fill="${colour ? '#e5ebff' : paint}">${pts.join('')}</g></g>
  </svg>`;
}
