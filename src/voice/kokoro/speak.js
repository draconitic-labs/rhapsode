// @ts-check
/**
 * Kokoro 82M (hexgrad, Apache-2.0) through ONNX Runtime, wherever that runs: a browser's
 * processor or graphics card, or Node. Phonemes come from `g2p.js`.
 */

/** Samples a second in what the model returns. */
export const RATE = 24000;
/** The most phonemes one run takes. */
const LONGEST = 500;
const VOCAB = {"$":0,";":1,":":2,",":3,".":4,"!":5,"?":6,"—":9,"…":10,"\"":11,"(":12,")":13,"“":14,"”":15," ":16,"̃":17,"ʣ":18,"ʥ":19,"ʦ":20,"ʨ":21,"ᵝ":22,"ꭧ":23,"A":24,"I":25,"O":31,"Q":33,"S":35,"T":36,"W":39,"Y":41,"ᵊ":42,"a":43,"b":44,"c":45,"d":46,"e":47,"f":48,"h":50,"i":51,"j":52,"k":53,"l":54,"m":55,"n":56,"o":57,"p":58,"q":59,"r":60,"s":61,"t":62,"u":63,"v":64,"w":65,"x":66,"y":67,"z":68,"ɑ":69,"ɐ":70,"ɒ":71,"æ":72,"β":75,"ɔ":76,"ɕ":77,"ç":78,"ɖ":80,"ð":81,"ʤ":82,"ə":83,"ɚ":85,"ɛ":86,"ɜ":87,"ɟ":90,"ɡ":92,"ɥ":99,"ɨ":101,"ɪ":102,"ʝ":103,"ɯ":110,"ɰ":111,"ŋ":112,"ɳ":113,"ɲ":114,"ɴ":115,"ø":116,"ɸ":118,"θ":119,"œ":120,"ɹ":123,"ɾ":125,"ɻ":126,"ʁ":128,"ɽ":129,"ʂ":130,"ʃ":131,"ʈ":132,"ʧ":133,"ʊ":135,"ʋ":136,"ʌ":138,"ɣ":139,"ɤ":140,"χ":142,"ʎ":143,"ʒ":147,"ʔ":148,"ˈ":156,"ˌ":157,"ː":158,"ʰ":162,"ʲ":164,"↓":169,"→":171,"↗":172,"↘":173,"ᵻ":177};

/** @typedef {{ run: (feeds: Record<string, any>) => Promise<Record<string, any>> }} Session */

/** Long phoneme strings cut where a reader would breathe. */
function breaths(/** @type {string} */ ps) {
  const out = [];
  while (ps.length > LONGEST) {
    const window = ps.slice(0, LONGEST);
    const at = Math.max(...['.', '!', '?', ';', ':', '—'].map((c) => window.lastIndexOf(c)));
    const cut = at > 120 ? at + 1 : window.lastIndexOf(',') > 120 ? window.lastIndexOf(',') + 1 : window.lastIndexOf(' ') > 0 ? window.lastIndexOf(' ') : LONGEST;
    out.push(ps.slice(0, cut).trim());
    ps = ps.slice(cut).trim();
  }
  if (ps) out.push(ps);
  return out;
}

/**
 * @param {{ Tensor: any, session: Session, style: Float32Array, phonemes: string, speed?: number }} job
 *   `style` is a voice file: one row of 256 numbers for every length of sentence.
 * @returns {Promise<Float32Array>}
 */
export async function speak({ Tensor, session, style, phonemes, speed = 1 }) {
  /** @type {Float32Array[]} */
  const parts = [];
  for (const piece of breaths(phonemes)) {
    const ids = [...piece].map((c) => VOCAB[c]).filter((id) => id !== undefined);
    if (!ids.length) continue;
    const row = Math.min(ids.length, style.length / 256 - 1) * 256;
    const out = await session.run({
      input_ids: new Tensor('int64', BigInt64Array.from([0, ...ids, 0], (n) => BigInt(n)), [1, ids.length + 2]),
      style: new Tensor('float32', style.slice(row, row + 256), [1, 256]),
      speed: new Tensor('float32', new Float32Array([speed]), [1]),
    });
    const wave = Object.values(out)[0];
    parts.push(/** @type {Float32Array} */ (wave.data));
  }
  if (parts.length === 1) return parts[0];
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}
