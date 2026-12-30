// A stand-in for node:crypto in a browser. Rhapsode only uses these digests to name things, so a
// short, quick hash does; nothing here protects anything.
export function createHash() {
  let [a, b, c, d] = [0xdeadbeef, 0x41c6ce57, 0x9e3779b9, 0x85ebca6b];
  const self = {
    update(/** @type {string} */ text) {
      for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        a = Math.imul(a ^ ch, 2654435761);
        b = Math.imul(b ^ ch, 1597334677);
        c = Math.imul(c ^ ch, 3266489917);
        d = Math.imul(d ^ ch, 668265263);
      }
      return self;
    },
    digest() {
      const mix = (x, y) => (Math.imul(x ^ (x >>> 16), 2246822507) ^ Math.imul(y ^ (y >>> 13), 3266489909)) >>> 0;
      return [mix(a, b), mix(b, c), mix(c, d), mix(d, a)].map((n) => n.toString(16).padStart(8, '0')).join('').repeat(2);
    },
  };
  return self;
}
