// The few path functions the reading stages use, on forward slashes.
const clean = (p) => {
  const out = [];
  for (const part of p.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return '/' + out.join('/');
};
const path = {
  resolve: (...parts) => clean(parts.reduce((a, b) => (b.startsWith('/') ? b : `${a}/${b}`), '/')),
  join: (...parts) => clean(parts.join('/')),
  dirname: (p) => p.replace(/\/[^/]*$/, '') || '/',
  basename: (p) => p.split('/').pop() ?? '',
  extname: (p) => /\.[^./]+$/.exec(p)?.[0] ?? '',
  sep: '/',
};
export default path;
