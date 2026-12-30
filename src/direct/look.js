// @ts-check
/**
 * The look of the stage, as the user chooses it and as the player draws it.
 *
 * The settings hold names ("folio", "ember", "faint"); the plan carries the numbers those names
 * stand for, so the player needs no table of its own and a plan always draws the same way. The
 * theme (src/direct/themes.js) is the art direction; the rest are the user's adjustments to it.
 */

/** The theme a video is drawn in when none has been chosen, or the chosen one cannot be read. */
export const DEFAULT_THEME = 'nocturne';

/**
 * Colour ramps. Colour on the stage means one thing, position in the document: a chapter's hue is
 * `from + span * h` in OKLCH, where h runs from 0 at the first chapter to 1 at the last. A ramp
 * is a range of hues. How light and how strong they are drawn belongs to the theme, whose ground
 * they have to be read against; the numbers here are the ones the studio draws them with, on black.
 * `theme`, the choice when nothing has been chosen, is the theme's own ramp.
 */
export const RAMPS = {
  spectrum: { name: 'Spectrum', from: 222, span: 216, chroma: 0.105, light: 0.84 },
  tide: { name: 'Tide', from: 180, span: 100, chroma: 0.1, light: 0.84 },
  ember: { name: 'Ember', from: 18, span: 76, chroma: 0.115, light: 0.84 },
  orchid: { name: 'Orchid', from: 278, span: 86, chroma: 0.105, light: 0.84 },
  /** No colour at all: everything in the ink of the text. */
  ink: { name: 'Ink', from: 0, span: 0, chroma: 0, light: 0.95 },
};

/**
 * Opacity of text, of equations and code, and of figures, once they have been read. Dimmed text
 * is still meant to be read: the voice often goes on talking about the line before.
 */
const AFTER = { dimmed: [0.58, 0.72, 0.86], bright: [0.8, 0.86, 0.92], faint: [0.14, 0.3, 0.5] };

/** Opacity of text the voice has not reached yet. */
const AHEAD = { hidden: 0, faint: 0.24 };

/** @typedef {typeof LOOK} LookSettings */

/** The look when nothing has been chosen. */
export const LOOK = { theme: DEFAULT_THEME, composition: 'scenes', size: 1, face: 'theme', ramp: 'theme', ahead: 'hidden', after: 'dimmed', chapterCards: true, figures: 'stage', rail: true, head: true, under: 'facts', underWords: '' };

/**
 * @param {Partial<LookSettings>} [chosen]
 * @param {{ id: string, ramp: { from: number, span: number, chroma: number, light: number } }} [theme]
 *   The theme the settings name, as `themeOf()` read it.
 * @returns {import('../types').Look}
 */
export function resolveLook(chosen = {}, theme = { id: DEFAULT_THEME, ramp: RAMPS.spectrum }) {
  const look = { ...LOOK, ...chosen };
  // Another ramp changes the hues. The theme still decides how light they are, and how strong:
  // a ramp's own strength is scaled by how much stronger or weaker the theme draws its colours
  // than the stage's own look does.
  const ramp = RAMPS[look.ramp];
  const strength = theme.ramp.chroma ? theme.ramp.chroma / RAMPS.spectrum.chroma : 1;
  // The ramp without colour is the ink itself: as light as text on a dark theme, as dark as text on a light one.
  const light = ramp && ramp.chroma === 0 ? (theme.ramp.light >= 0.6 ? ramp.light : 0.25) : theme.ramp.light;
  const colour = ramp ? { from: ramp.from, span: ramp.span, chroma: Math.round(ramp.chroma * strength * 1000) / 1000, light } : theme.ramp;
  return {
    theme: theme.id,
    composition: look.composition === 'scroll' ? 'scroll' : 'scenes',
    size: look.size,
    face: look.face === 'sans' || look.face === 'serif' ? look.face : 'theme',
    from: colour.from,
    span: colour.span,
    chroma: colour.chroma,
    light: colour.light,
    ahead: AHEAD[look.ahead] ?? 0,
    dim: /** @type {[number, number, number]} */ (AFTER[look.after] ?? AFTER.dimmed),
    rail: look.rail,
    head: look.head,
    under: look.under === 'words' || look.under === 'none' ? look.under : 'facts',
    underWords: look.underWords,
  };
}
