/**
 * Chord finder: every playable voicing of a chord within a box of strings
 * and frets.
 *
 * A voicing sounds every tone of the chord (all four of a seventh chord --
 * see ChordSymbol.chordTones) and nothing else; strings outside the box are
 * muted. Any tone may be in the bass unless `rootInBass` is set.
 *
 * Playability. Fretted notes (open strings don't count) must fit within
 * `maxSpan` frets, inclusive, and be fingerable by one hand:
 *
 *  - Four fingers fret four notes. The thumb, wrapped over the neck, can
 *    add a fifth -- but only on the thumb-side string, the tuning's lowest,
 *    and no higher up the neck than any finger.
 *  - More fretted notes than that need a barre: one finger laid across a
 *    run of adjacent strings at one fret, covering every note at that fret
 *    in the run. Every string under the barre must be fretted at or above
 *    it (an open or muted string can't sit under a finger). Only one barre
 *    is allowed, so the notes it doesn't cover must fit the three fingers
 *    left (plus the thumb).
 *
 * That's what lets `minFretted` find chop chords: raise it to the number of
 * strings and every voicing is fully fretted, so it can be choked off by
 * relaxing the hand.
 */

import type { Chord } from "./chordparse";
import { MAX_CHORD_CHART_FRETS } from "./layout";
import type { ChordSymbol } from "./chordSymbol";
import type { ChordsDocument } from "./document";
import { DEFAULT_TUNING, noteToSemitone } from "./tuning";
import { stringifyPerStringCompact } from "./chartFieldResolver";
import { formatVoicing } from "./triads";
import type { FretRange, StringRange } from "./scaleFinder";

export class ChordFinderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChordFinderError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Highest fret a search may reach; same cap as the other finders'. */
export const MAX_FRET = 24;
export const DEFAULT_FRETS: FretRange = [0, 12];
/** Inclusive fret width of a voicing's fretted notes. */
export const DEFAULT_MAX_SPAN = 4;
/** The widest span a chord chart can draw. */
export const MAX_SPAN = MAX_CHORD_CHART_FRETS;
export const DEFAULT_COLUMNS = 6;

/** Fingers available for fretting, not counting the thumb. */
const FINGERS = 4;

export interface ChordFinderOptions {
  /** One note per string, low string first (as parseTuning returns). Default: standard. */
  tuning?: readonly string[];
  /** Guitar string numbers, 1 = highest, inclusive. Default: every string. */
  strings?: StringRange;
  /** Default {@link DEFAULT_FRETS}; 0 allows open strings. */
  frets?: FretRange;
  /** Default {@link DEFAULT_MAX_SPAN}; at most {@link MAX_SPAN}. */
  maxSpan?: number;
  /** No muted string between the lowest and highest sounding strings. */
  adjacent?: boolean;
  /** At least this many fretted (not open) notes. Default 0. */
  minFretted?: number;
  /** The lowest sounding note must be the root. */
  rootInBass?: boolean;
}

/** A barre: one finger at `fret` across strings `strings` (guitar numbers, low string first). */
export interface Barre {
  fret: number;
  strings: [number, number];
}

export interface ChordFingering {
  barre?: Barre;
  /** Guitar string number the thumb frets, when it's needed. */
  thumb?: number;
}

export interface ChordFinderVoicing {
  /** Full-width chord, low string first, with unused strings muted. */
  frets: Chord;
  /** Guitar string number (1 = highest) -> interval label ("R", "b3", ...). */
  intervals: Record<number, string>;
  /** Guitar string numbers carrying the root, low string first. */
  rootStrings: number[];
  /** The lowest fretted note, or 0 if every string is open. */
  position: number;
  /** How the hand can play it. */
  fingering: ChordFingering;
}

export interface ChordFinderResult {
  chord: ChordSymbol;
  /** Up the neck, then more strings first. */
  voicings: ChordFinderVoicing[];
  strings: StringRange;
  frets: FretRange;
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/**
 * How `frets` (low string first) can be fingered, or null if it can't be
 * with one hand. Prefers no thumb, then no barre.
 */
export function fingerChord(frets: readonly (number | null)[]): ChordFingering | null {
  const stringCount = frets.length;
  const fretted = frets.flatMap((f, i) => (f !== null && f > 0 ? [i] : []));
  const thumbChoices = frets[0] !== null && frets[0] > 0 ? [false, true] : [false];

  for (const thumb of thumbChoices) {
    const rest = thumb ? fretted.filter((i) => i !== 0) : fretted;
    if (thumb && rest.some((i) => (frets[i] as number) < (frets[0] as number))) continue;
    const withThumb = (fingering: ChordFingering): ChordFingering =>
      thumb ? { ...fingering, thumb: stringCount } : fingering;
    if (rest.length <= FINGERS) return withThumb({});

    // One barre, lowest fret first: the index-finger barre is the usual one.
    const barreFrets = [...new Set(rest.map((i) => frets[i] as number))].sort((a, b) => a - b);
    for (const fret of barreFrets) {
      // Runs of strings the barre could lie across: fretted at or above it.
      let i = thumb ? 1 : 0;
      while (i < stringCount) {
        const under = (k: number) => frets[k] !== null && (frets[k] as number) >= fret && (frets[k] as number) > 0;
        if (!under(i)) {
          i++;
          continue;
        }
        let end = i;
        while (end + 1 < stringCount && under(end + 1)) end++;
        const covered = [];
        for (let k = i; k <= end; k++) if (frets[k] === fret) covered.push(k);
        if (covered.length >= 2 && rest.length - covered.length <= FINGERS - 1) {
          const low = covered[0];
          const high = covered[covered.length - 1];
          return withThumb({ barre: { fret, strings: [stringCount - low, stringCount - high] } });
        }
        i = end + 1;
      }
    }
  }
  return null;
}

export function findChordVoicings(chord: ChordSymbol, options: ChordFinderOptions = {}): ChordFinderResult {
  const tuning = options.tuning ?? DEFAULT_TUNING;
  const stringCount = tuning.length;
  const strings = options.strings ?? [1, stringCount];
  const frets = options.frets ?? DEFAULT_FRETS;
  const maxSpan = options.maxSpan ?? DEFAULT_MAX_SPAN;
  const minFretted = options.minFretted ?? 0;
  const tones = chord.chordTones;

  if (strings[0] < 1 || strings[1] > stringCount) {
    throw new ChordFinderError(`strings must be within 1-${stringCount} for a ${stringCount}-string tuning`);
  }
  if (frets[1] > MAX_FRET) throw new ChordFinderError(`frets must be within 0-${MAX_FRET}`);
  if (!Number.isInteger(maxSpan) || maxSpan < 1 || maxSpan > MAX_SPAN) {
    throw new ChordFinderError(`max span must be 1-${MAX_SPAN} frets, the most a chord chart can show`);
  }
  if (!Number.isInteger(minFretted) || minFretted < 0) {
    throw new ChordFinderError("minimum fretted notes must be a non-negative integer");
  }
  const searched = strings[1] - strings[0] + 1;
  if (searched < tones.length) {
    throw new ChordFinderError(
      `${chord.symbol} has ${tones.length} notes, but only ${searched} string${searched === 1 ? " is" : "s are"} searched`,
    );
  }
  if (minFretted > searched) {
    throw new ChordFinderError(`at least ${minFretted} fretted notes can't fit on ${searched} strings`);
  }

  // String index (0 = lowest) -> the frets in range that play a chord tone, with that tone's index.
  const toneAt = new Map(tones.map((t, k) => [mod12(chord.rootPitchClass + t.semitones), k]));
  const choices: { fret: number; tone: number }[][] = tuning.map((note, index) => {
    const stringNumber = stringCount - index;
    if (stringNumber < strings[0] || stringNumber > strings[1]) return [];
    const open = noteToSemitone(note);
    const list = [];
    for (let fret = frets[0]; fret <= frets[1]; fret++) {
      const tone = toneAt.get(mod12(open + fret));
      if (tone !== undefined) list.push({ fret, tone });
    }
    return list;
  });

  const allTones = (1 << tones.length) - 1;
  const voicings: ChordFinderVoicing[] = [];
  const current: (number | null)[] = new Array(stringCount).fill(null);
  const toneOf: (number | null)[] = new Array(stringCount).fill(null);

  const finish = (mask: number) => {
    if (mask !== allTones) return;
    const sounding = current.flatMap((f, i) => (f !== null ? [i] : []));
    const frettedCount = current.filter((f) => f !== null && f > 0).length;
    if (frettedCount < minFretted) return;
    if (options.adjacent && sounding[sounding.length - 1] - sounding[0] + 1 !== sounding.length) return;
    if (options.rootInBass && toneOf[sounding[0]] !== 0) return;
    const fingering = fingerChord(current);
    if (fingering === null) return;

    const intervals: Record<number, string> = {};
    const rootStrings: number[] = [];
    for (const i of sounding) {
      intervals[stringCount - i] = tones[toneOf[i] as number].label;
      if (toneOf[i] === 0) rootStrings.push(stringCount - i);
    }
    const fretted = current.filter((f): f is number => f !== null && f > 0);
    voicings.push({
      frets: [...current],
      intervals,
      rootStrings,
      position: fretted.length > 0 ? Math.min(...fretted) : 0,
      fingering,
    });
  };

  const search = (index: number, mask: number, low: number, high: number) => {
    if (index === stringCount) return finish(mask);
    // Muted.
    current[index] = null;
    toneOf[index] = null;
    search(index + 1, mask, low, high);
    for (const { fret, tone } of choices[index]) {
      let nextLow = low;
      let nextHigh = high;
      if (fret > 0) {
        nextLow = Math.min(low, fret);
        nextHigh = Math.max(high, fret);
        if (nextHigh - nextLow + 1 > maxSpan) continue;
      }
      current[index] = fret;
      toneOf[index] = tone;
      search(index + 1, mask | (1 << tone), nextLow, nextHigh);
    }
    current[index] = null;
    toneOf[index] = null;
  };
  search(0, 0, Infinity, -Infinity);

  if (voicings.length === 0) {
    throw new ChordFinderError(
      `no playable ${chord.symbol} voicing fits strings ${formatRange(strings)}, frets ${formatRange(frets)}` +
        " -- try more strings or frets, a larger max span, or fewer constraints",
    );
  }

  const soundingCount = (v: ChordFinderVoicing) => v.frets.filter((f) => f !== null).length;
  voicings.sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    if (soundingCount(a) !== soundingCount(b)) return soundingCount(b) - soundingCount(a);
    for (let i = 0; i < stringCount; i++) {
      const fa = a.frets[i] ?? -1;
      const fb = b.frets[i] ?? -1;
      if (fa !== fb) return fa - fb;
    }
    return 0;
  });
  return { chord, voicings, strings, frets };
}

const formatRange = ([low, high]: [number, number]) => (low === high ? String(low) : `${low}-${high}`);

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * A FretCharts bulk-mode CSV, one row per voicing: notes, root,
 * string-labels, plus a tuning column when `tuning` is given (omit it for
 * standard tuning). Charts are unlabeled; the grid's collection label
 * names the chord.
 */
export function voicingsToCsv(result: ChordFinderResult, tuning?: string, stringCount = DEFAULT_TUNING.length): string {
  const header = ["notes", "root", "string-labels"];
  if (tuning !== undefined) header.push("tuning");
  const rows = result.voicings.map((v) => {
    const row = [formatVoicing(v.frets), v.rootStrings.join(","), stringifyPerStringCompact(v.intervals, stringCount) ?? ""];
    if (tuning !== undefined) row.push(tuning);
    return row.map(csvCell).join(",");
  });
  return [header.join(","), ...rows].join("\n") + "\n";
}

export interface ChordFinderDocumentOptions {
  /** The grid's title. Default: the chord symbol. Empty for none. */
  label?: string;
  /** Tuning notation as given, e.g. "DADGBE"; omit for standard tuning. */
  tuning?: string;
  /** Default {@link DEFAULT_COLUMNS}. */
  columns?: number;
}

/** The result as a `type: chords` FretCharts file, its CSV inline. */
export function chordFinderDocument(result: ChordFinderResult, options: ChordFinderDocumentOptions = {}): ChordsDocument {
  const label = options.label ?? result.chord.symbol;
  const stringCount = result.voicings[0].frets.length;
  return {
    type: "chords",
    ...(label !== "" ? { collectionLabel: label } : {}),
    columns: options.columns ?? DEFAULT_COLUMNS,
    csv: voicingsToCsv(result, options.tuning, stringCount),
  };
}
