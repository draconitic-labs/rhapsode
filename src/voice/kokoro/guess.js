// @ts-check
/**
 * How a word nobody has written down is probably said: the encoder and decoder of g2p_en
 * (Kyubyong Park and Jongseok Kim, Apache-2.0), run by hand. Weights are 8-bit, one scale a row,
 * in `guess.bin`; `guess.json` says where each matrix is.
 */
const LETTERS = ['', '', '', ...'abcdefghijklmnopqrstuvwxyz'];
const SOUNDS = 'pad unk s /s AA0 AA1 AA2 AE0 AE1 AE2 AH0 AH1 AH2 AO0 AO1 AO2 AW0 AW1 AW2 AY0 AY1 AY2 B CH D DH EH0 EH1 EH2 ER0 ER1 ER2 EY0 EY1 EY2 F G HH IH0 IH1 IH2 IY0 IY1 IY2 JH K L M N NG OW0 OW1 OW2 OY0 OY1 OY2 P R S SH T TH UH0 UH1 UH2 UW UW0 UW1 UW2 V W Y Z ZH'.split(' ');
const IPA = { AA: 'ɑ', AE: 'æ', AH: 'ʌ', AO: 'ɔ', AW: 'W', AY: 'I', B: 'b', CH: 'ʧ', D: 'd', DH: 'ð', EH: 'ɛ', ER: 'ɜɹ', EY: 'A', F: 'f', G: 'ɡ', HH: 'h', IH: 'ɪ', IY: 'i', JH: 'ʤ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ŋ', OW: 'O', OY: 'Y', P: 'p', R: 'ɹ', S: 's', SH: 'ʃ', T: 't', TH: 'θ', UH: 'ʊ', UW: 'u', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ' };

/**
 * @param {ArrayBuffer} bin
 * @param {Record<string, { shape: number[], at: number, scale: number }>} index
 * @returns {(word: string) => string}
 */
export function makeGuess(bin, index) {
  /** @type {Record<string, Float32Array>} */
  const w = {};
  for (const [name, { shape, at, scale }] of Object.entries(index)) {
    const [rows, cols] = shape.length === 1 ? [1, shape[0]] : shape;
    const scales = new Float32Array(bin.slice(scale, scale + rows * 4));
    const raw = new Int8Array(bin, at, rows * cols);
    const out = (w[name] = new Float32Array(rows * cols));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = raw[r * cols + c] * scales[r];
  }
  const H = index.enc_w_hh.shape[1];
  const E = index.enc_emb.shape[1];
  const mul = (m, rows, x, b) => {
    const out = new Float32Array(rows);
    const cols = x.length;
    for (let r = 0; r < rows; r++) {
      let sum = b[r];
      for (let c = 0; c < cols; c++) sum += m[r * cols + c] * x[c];
      out[r] = sum;
    }
    return out;
  };
  const step = (side, x, h) => {
    const a = mul(w[`${side}_w_ih`], 3 * H, x, w[`${side}_b_ih`]);
    const b = mul(w[`${side}_w_hh`], 3 * H, h, w[`${side}_b_hh`]);
    const next = new Float32Array(H);
    for (let i = 0; i < H; i++) {
      const r = 1 / (1 + Math.exp(-(a[i] + b[i])));
      const z = 1 / (1 + Math.exp(-(a[H + i] + b[H + i])));
      next[i] = (1 - z) * Math.tanh(a[2 * H + i] + r * b[2 * H + i]) + z * h[i];
    }
    return next;
  };
  const row = (m, i) => w[m].subarray(i * E, (i + 1) * E);

  return (word) => {
    let h = new Float32Array(H);
    for (const c of word) h = step('enc', row('enc_emb', Math.max(1, LETTERS.indexOf(c))), h);
    h = step('enc', row('enc_emb', 2), h);
    let x = row('dec_emb', 2);
    let out = '';
    let stressed = false;
    for (let n = 0; n < 20; n++) {
      h = step('dec', x, h);
      const logits = mul(w.fc_w, SOUNDS.length, h, w.fc_b);
      let best = 0;
      for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
      if (best === 3) break;
      const [, name, stress] = /^([A-Z]+)(\d?)$/.exec(SOUNDS[best]) ?? [];
      if (name) {
        const mark = stress === '1' ? (stressed ? 'ˌ' : 'ˈ') : stress === '2' ? 'ˌ' : '';
        if (mark === 'ˈ') stressed = true;
        out += mark + (name === 'AH' && stress === '0' ? 'ə' : name === 'ER' && stress === '0' ? 'əɹ' : IPA[name]);
      }
      x = row('dec_emb', best);
    }
    return out;
  };
}
