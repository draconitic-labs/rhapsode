// @ts-check
/**
 * Video encoders. Each is a way of calling ffmpeg; which ones can run depends on the machine
 * (the graphics-card encoders need a working driver), so each is tried on a few black frames
 * before the studio offers it.
 */
import { ffmpeg } from '../ffmpeg.js';

/** Constant-quality level for each encoder at the three qualities the studio offers. */
const level = (small, standard, fine) => (quality) => String({ small, standard, fine }[quality] ?? standard);

/** @type {Record<string, { name: string, card: boolean, args: (quality: string) => string[] }>} */
export const ENCODERS = {
  libx264: { name: 'H.264 on the processor', card: false, args: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', level(21, 17, 14)(q)] },
  libx265: { name: 'HEVC on the processor', card: false, args: (q) => ['-c:v', 'libx265', '-preset', 'medium', '-crf', level(24, 20, 17)(q), '-tag:v', 'hvc1', '-x265-params', 'log-level=error'] },
  h264_nvenc: { name: 'H.264 on a graphics card', card: true, args: (q) => ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', level(25, 20, 16)(q), '-b:v', '0'] },
  hevc_nvenc: { name: 'HEVC on a graphics card', card: true, args: (q) => ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', level(27, 22, 18)(q), '-b:v', '0', '-tag:v', 'hvc1'] },
  av1_nvenc: { name: 'AV1 on a graphics card', card: true, args: (q) => ['-c:v', 'av1_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', level(32, 27, 22)(q), '-b:v', '0'] },
};

/**
 * The encoder a render uses. `auto` is the graphics card's H.264 while the card can run it, and the
 * processor's when it cannot. The picture is as close to the drawn frames either way, so the card
 * is taken for the processor time it saves; its files are somewhat larger.
 * @param {string} id
 */
export async function pickEncoder(id) {
  if (ENCODERS[id]) return id;
  return (await tryEncoders()).find((e) => e.id === 'h264_nvenc')?.ok ? 'h264_nvenc' : 'libx264';
}

/** @type {{ at: number, list: { id: string, name: string, card: boolean, ok: boolean, reason?: string }[] } | null} */
let tried = null;

/**
 * Every encoder, with whether it works here right now. Each is run on a fifth of a second of
 * black, with the arguments a real render would use. The answer is kept for a minute.
 */
export async function tryEncoders() {
  if (tried && Date.now() - tried.at < 60_000) return tried.list;
  const list = await Promise.all(
    Object.entries(ENCODERS).map(async ([id, encoder]) => {
      try {
        await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=0.2', '-vf', 'format=yuv420p', ...encoder.args('standard'), '-f', 'null', '-']);
        return { id, name: encoder.name, card: encoder.card, ok: true };
      } catch (err) {
        const lines = /** @type {Error} */ (err).message.split('\n').map((l) => l.replace(/^\[[^\]]*\]\s*/, '').trim()).filter(Boolean);
        const mismatch = lines.some((l) => /DRIVER_MISMATCH/.test(l));
        const reason = mismatch ? 'The graphics driver and its libraries do not match until the computer is restarted.' : lines.find((l) => /cannot|could not|failed|no (capable|nvenc)|not (found|supported)|unsupported|error/i.test(l)) ?? lines[lines.length - 1] ?? 'It did not run.';
        return { id, name: encoder.name, card: encoder.card, ok: false, reason: reason.slice(0, 160) };
      }
    }),
  );
  tried = { at: Date.now(), list };
  return list;
}
