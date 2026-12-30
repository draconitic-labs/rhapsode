"""Packs the pronunciation data for Rhapsode's JavaScript reader: guess.bin, guess.json, words-us.json, words-gb.json."""
import json, os, sys
import numpy as np
src, misaki, out = sys.argv[1:4]
z = np.load(src)
blob = bytearray(); index = {}
for name in ['enc_emb','enc_w_ih','enc_w_hh','enc_b_ih','enc_b_hh','dec_emb','dec_w_ih','dec_w_hh','dec_b_ih','dec_b_hh','fc_w','fc_b']:
    a = z[name].astype(np.float32); m = a.reshape(1, -1) if a.ndim == 1 else a
    s = np.abs(m).max(1) / 127; s[s == 0] = 1
    q = np.round(m / s[:, None]).astype(np.int8)
    while len(blob) % 4: blob.append(0)
    scale = len(blob); blob += s.astype('<f4').tobytes(); at = len(blob); blob += q.tobytes()
    index[name] = {'shape': list(a.shape), 'at': at, 'scale': scale}
open(os.path.join(out, 'guess.bin'), 'wb').write(blob)
json.dump(index, open(os.path.join(out, 'guess.json'), 'w'), separators=(',', ':'))
for v in ['us', 'gb']:
    d = {k: json.load(open(f'{misaki}/{v}_{k}.json')) for k in ['gold', 'silver']}
    json.dump(d, open(os.path.join(out, f'words-{v}.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
