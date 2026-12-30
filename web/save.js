// @ts-check
/** Keeping the film: a video, the sound, captions, chapters and the words. */
import { AudioBufferSource, BufferTarget, Mp4OutputFormat, Output, QUALITY_HIGH, VideoSample, VideoSampleSource, WavOutputFormat, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { STAGE, chapterList, spokenTimeline, srt, transcript } from './film.js';
import { fit, playerFor } from './stage.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

/** @type {{ stop: boolean } | null} */
let job = null;

/** @param {{ film: any, narrator: any, voice: any, theme: any, home: string, takeRecording: () => Promise<void> }} ctx */
export function openSave(ctx) {
  const box = /** @type {HTMLDialogElement} */ ($('saving'));
  const { film, narrator } = ctx;
  const name = film.doc.source.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Film';
  const words = $('save-status');
  const say = (/** @type {string} */ text, bad = false) => {
    words.textContent = text;
    words.classList.toggle('bad', bad);
  };
  const busy = (/** @type {boolean} */ on) => {
    for (const b of box.querySelectorAll('[data-save]')) /** @type {HTMLButtonElement} */ (b).disabled = on;
    $('save-stop').hidden = !on;
    $('save-close').hidden = on;
    $('save-bar').hidden = !on;
  };
  say('');
  busy(false);
  $('save-picture').replaceChildren();
  $('save-picture').hidden = true;
  box.showModal();
  const drawable = 'requestPaint' in HTMLCanvasElement.prototype && 'VideoEncoder' in window;
  $('save-film').hidden = !drawable;
  $('save-no-film').hidden = drawable;

  /** Waits for every sentence to be spoken, then gives the timeline as it really runs. */
  async function spoken(/** @type {{ stop: boolean }} */ me) {
    await ctx.takeRecording().catch(() => {});
    narrator.recall();
    narrator.make();
    while (narrator.done < narrator.total) {
      if (me.stop) throw new Error('stopped');
      if (narrator.problem) throw new Error(narrator.problem);
      const [done, total] = ctx.voice.fetched;
      if (ctx.voice.state === 'fetching') say(`Getting the voice, ${Math.round(done / 1e6)} of ${Math.round(total / 1e6) || 92} MB. Once only.`);
      else say(`Speaking: ${narrator.done} of ${narrator.total} sentences`);
      progress(narrator.done / narrator.total);
      await new Promise((r) => setTimeout(r, 200));
      narrator.make();
    }
    const length = new Map(narrator.parts.map((/** @type {any} */ p) => [p.id, p.length]));
    return spokenTimeline(film.script, (id) => length.get(id) ?? 0);
  }
  const progress = (/** @type {number} */ p) => $('save-bar').style.setProperty('--done', String(p));

  async function mix(/** @type {any} */ timeline) {
    const out = new OfflineAudioContext(1, Math.ceil(timeline.duration * 48000), 48000);
    narrator.parts.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
      if (!p.sound) return;
      const node = out.createBufferSource();
      node.buffer = p.sound.buffer;
      node.connect(out.destination);
      node.start(timeline.cues[i].start, p.sound.at, p.sound.length);
    });
    return out.startRendering();
  }

  /** Runs one job at a time and says how it ended. */
  const run = (/** @type {(me: { stop: boolean }) => Promise<string>} */ work) => async () => {
    const me = (job = { stop: false });
    busy(true);
    progress(0);
    try {
      say(await work(me));
    } catch (err) {
      const why = /** @type {Error} */ (err).message;
      why === 'stopped' ? say('Stopped.') : say(why, true);
    } finally {
      busy(false);
      $('save-picture').replaceChildren();
      $('save-picture').hidden = true;
      job = null;
    }
  };

  $('save-film').onclick = run(async (me) => {
    const timeline = await spoken(me);
    const plan = film.plan(timeline, { look: {}, theme: ctx.theme });
    const picture = $('save-picture');
    picture.hidden = false;
    fit(picture);
    const { player, el } = await playerFor(plan, ctx.home, picture, true);
    el.className = '';
    const sheet = player.sheet();
    if (!sheet) throw new Error('This browser cannot draw the film. A current Chrome or Edge can.');

    const { fps, width, height } = STAGE;
    const config = { codec: /** @type {const} */ ('avc'), bitrate: 6_000_000, keyFrameInterval: 4 };
    if (!(await canEncodeVideo('avc', { width, height, bitrate: config.bitrate }))) throw new Error('This browser cannot write H.264 video.');
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new VideoSampleSource(config);
    output.addVideoTrack(video, { frameRate: fps });
    const sound = await mix(timeline);
    const codec = (await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: 48000, bitrate: 128000 })) ? 'aac' : 'opus';
    const audio = new AudioBufferSource({ codec, bitrate: QUALITY_HIGH });
    output.addAudioTrack(audio);
    output.setMetadataTags({ title: film.doc.source.title });
    await output.start();
    await audio.add(sound);
    audio.close();

    const frames = Math.ceil(timeline.duration * fps);
    const began = performance.now();
    let last = '';
    /** The picture as it stands, used again for as long as nothing on the stage moves. @type {VideoFrame | null} */
    let held = null;
    for (let n = 0; n < frames; n++) {
      if (me.stop) {
        await output.cancel();
        throw new Error('stopped');
      }
      const t = n / fps;
      const looks = player.signatureAt(t);
      if (looks !== last) {
        player.seek(t);
        await sheet.paint();
        held?.close();
        held = new VideoFrame(sheet.canvas, { timestamp: 0 });
        last = looks;
      }
      const sample = new VideoSample(new VideoFrame(/** @type {VideoFrame} */ (held), { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) }));
      await video.add(sample);
      sample.close();
      if (n % 15 === 0) {
        progress(n / frames);
        const left = ((performance.now() - began) / (n + 1)) * (frames - n) / 1000;
        say(document.hidden ? 'Waiting: the film is drawn while this tab is in front.' : `Drawing the film${n > 90 ? `, about ${left < 90 ? `${Math.ceil(left / 5) * 5} seconds` : `${Math.round(left / 60)} minutes`} left` : ''}`);
      }
    }
    held?.close();
    say('Finishing the file.');
    await output.finalize();
    keep(new Blob([/** @type {ArrayBuffer} */ (output.target.buffer)], { type: 'video/mp4' }), `${name}.mp4`);
    return `Saved ${name}.mp4`;
  });

  $('save-sound').onclick = run(async (me) => {
    const timeline = await spoken(me);
    const sound = await mix(timeline);
    const aac = await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: 48000, bitrate: 128000 });
    const output = new Output({ format: aac ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WavOutputFormat(), target: new BufferTarget() });
    const source = new AudioBufferSource(aac ? { codec: 'aac', bitrate: QUALITY_HIGH } : { codec: 'pcm-s16' });
    output.addAudioTrack(source);
    output.setMetadataTags({ title: film.doc.source.title });
    await output.start();
    await source.add(sound);
    await output.finalize();
    const file = `${name}.${aac ? 'm4a' : 'wav'}`;
    keep(new Blob([/** @type {ArrayBuffer} */ (output.target.buffer)], { type: aac ? 'audio/mp4' : 'audio/wav' }), file);
    return `Saved ${file}`;
  });
  const text = (/** @type {string} */ what, /** @type {(t: any) => string} */ make) =>
    run(async (me) => {
      const timeline = await spoken(me);
      keep(new Blob([make(timeline)], { type: 'text/plain' }), `${name}${what}`);
      return `Saved ${name}${what}`;
    });
  $('save-captions').onclick = text('.srt', (t) => srt(film.script, t));
  $('save-chapters').onclick = text(' chapters.txt', (t) => chapterList(film.plan(t, { look: {}, theme: ctx.theme })));
  $('save-stop').onclick = () => job && (job.stop = true);
  $('save-close').onclick = () => box.close();
  box.oncancel = (e) => job && e.preventDefault();
}

/** Hands a file to the browser's downloads. */
function keep(/** @type {Blob} */ blob, /** @type {string} */ name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
