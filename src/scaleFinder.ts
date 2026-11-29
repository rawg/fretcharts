/**
 * Scale finder: every place a scale's notes fall within a box of strings
 * and frets, as scale-chart markers.
 *
 * A scale is described either as a tonic and a scale name ("A minor
 * pentatonic", "F# dorian") or as a list of note names ("A C D E G"),
 * whose first note is the root. Named scales are spelled with one letter
 * per degree (B major has A#, Gb major has Cb); a list keeps the spelling
 * it was given.
 *
 * Unlike the triad finder there's nothing to choose between: every
 * matching string and fret in the box is a note of the result. Roots get
 * the "root" class. The box picks the chart: one that fits a scale chart's
 * five-fret window draws as a scale chart, anything wider as a neck
 * diagram over exactly the requested frets.
 */

import type { NoteMarker } from "./types";
import type { NeckDocument, ScaleDocument } from "./document";
import { DEFAULT_TUNING, noteToSemitone } from "./tuning";
import { stringifyNoteMarkersCompact } from "./chartFieldResolver";

export class ScaleFinderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScaleFinderError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Highest fret a search may reach; same cap as the triad finder's. */
export const MAX_FRET = 24;
export const DEFAULT_FRETS: FretRange = [0, 12];
/** Scale-chart markers only exist for strings 1-6 (see NoteMarker). */
export const MAX_STRING = 6;

/** Inclusive, low first. Strings are guitar string numbers, 1 = highest. */
export type FretRange = [number, number];
export type StringRange = [number, number];

export type ScaleLabels = "intervals" | "notes" | "none";
export const SCALE_LABELS: readonly ScaleLabels[] = ["intervals", "notes", "none"];

export interface ScaleNote {
  /** Pitch class, 0-11 (C = 0). */
  pitch: number;
  /** Spelled note name, e.g. "F#" or "Bb". */
  name: string;
  /** Interval above the root: "R", "b3", "#4", ... */
  interval: string;
}

export interface Scale {
  /** The canonical scale name ("minor pentatonic"), absent for a note list. */
  name?: string;
  /** The root's spelled name. */
  root: string;
  /** Root first, then upward within the octave. */
  notes: ScaleNote[];
}

// ---------------------------------------------------------------------------
// Scale names
// ---------------------------------------------------------------------------

const SCALES: Record<string, readonly string[]> = {
  major: ["R", "2", "3", "4", "5", "6", "7"],
  minor: ["R", "2", "b3", "4", "5", "b6", "b7"],
  dorian: ["R", "2", "b3", "4", "5", "6", "b7"],
  phrygian: ["R", "b2", "b3", "4", "5", "b6", "b7"],
  lydian: ["R", "2", "3", "#4", "5", "6", "7"],
  mixolydian: ["R", "2", "3", "4", "5", "6", "b7"],
  locrian: ["R", "b2", "b3", "4", "b5", "b6", "b7"],
  "major pentatonic": ["R", "2", "3", "5", "6"],
  "minor pentatonic": ["R", "b3", "4", "5", "b7"],
  blues: ["R", "b3", "4", "b5", "5", "b7"],
  "major blues": ["R", "2", "b3", "3", "5", "6"],
};

const ALIASES: Record<string, string> = {
  ionian: "major",
  aeolian: "minor",
  "natural minor": "minor",
  "minor blues": "blues",
};

/** The recognized scale names, canonical names first, then aliases. */
export const SCALE_NAMES: readonly string[] = [...Object.keys(SCALES), ...Object.keys(ALIASES)];

const DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];

/** Semitones above the root for an interval label like "b3" or "#4". */
function intervalSemitones(interval: string): number {
  if (interval === "R") return 0;
  const match = /^(b|#)?(\d)$/.exec(interval) as RegExpExecArray;
  const offset = match[1] === "b" ? -1 : match[1] === "#" ? 1 : 0;
  return DEGREE_SEMITONES[Number(match[2]) - 1] + offset;
}

/** The interval label for a pitch `semitones` above the root, when a list gives no degrees. */
const CHROMATIC_INTERVALS = ["R", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"];

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** "A#" -> "A#"; one letter per degree, so the accidental can be double. */
function spell(rootName: string, interval: string): string {
  const degree = interval === "R" ? 1 : Number(interval.slice(-1));
  const letter = LETTERS[(LETTERS.indexOf(rootName[0]) + degree - 1) % 7];
  const target = mod12(noteToSemitone(rootName) + intervalSemitones(interval));
  let diff = mod12(target - DEGREE_SEMITONES[LETTERS.indexOf(letter)]);
  if (diff > 6) diff -= 12;
  return letter + (diff > 0 ? "#".repeat(diff) : "b".repeat(-diff));
}

const NOTE_NAME = /^([A-Ga-g])(#|b)?$/;

/** "a" -> "A", "bb" -> "Bb"; undefined if it isn't a note name. */
function normalizeNoteName(token: string): string | undefined {
  const match = NOTE_NAME.exec(token);
  return match ? match[1].toUpperCase() + (match[2] ?? "") : undefined;
}

/**
 * Parses "A minor pentatonic" (a tonic and a scale name, case-insensitive)
 * or "A C D E G" / "A, C, D, E, G" (note names, the first being the root).
 */
export function parseScale(text: string): Scale {
  const tokens = text.trim().split(/[\s,]+/).filter((t) => t !== "");
  if (tokens.length === 0) throw new ScaleFinderError("describe a scale, e.g. \"A minor pentatonic\" or \"A C D E G\"");

  const names = tokens.map(normalizeNoteName);
  if (names.every((n) => n !== undefined)) return scaleFromNotes(names as string[]);

  const root = names[0];
  if (root === undefined) {
    throw new ScaleFinderError(
      `${JSON.stringify(tokens[0])} isn't a note name; start with a tonic like "A" or "F#", e.g. "A minor pentatonic"`,
    );
  }
  const typed = tokens.slice(1).join(" ").toLowerCase();
  const name = ALIASES[typed] ?? typed;
  const intervals = SCALES[name];
  if (intervals === undefined) {
    throw new ScaleFinderError(
      `unknown scale ${JSON.stringify(tokens.slice(1).join(" "))}; expected one of: ${SCALE_NAMES.join(", ")}`,
    );
  }
  return {
    name,
    root,
    notes: intervals.map((interval) => ({
      pitch: mod12(noteToSemitone(root) + intervalSemitones(interval)),
      name: spell(root, interval),
      interval,
    })),
  };
}

function scaleFromNotes(names: string[]): Scale {
  const rootPitch = noteToSemitone(names[0]);
  const byPitch = new Map<number, string>();
  for (const name of names) {
    const pitch = noteToSemitone(name);
    const earlier = byPitch.get(pitch);
    if (earlier !== undefined) {
      throw new ScaleFinderError(
        earlier === name ? `${name} is listed twice` : `${earlier} and ${name} are the same note`,
      );
    }
    byPitch.set(pitch, name);
  }
  const notes = [...byPitch].map(([pitch, name]) => ({
    pitch,
    name,
    interval: CHROMATIC_INTERVALS[mod12(pitch - rootPitch)],
  }));
  notes.sort((a, b) => mod12(a.pitch - rootPitch) - mod12(b.pitch - rootPitch));
  return { root: names[0], notes };
}

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

/** "5-8" -> [5, 8]; "5" -> [5, 5]. Either order is accepted. */
export function parseRange(text: string, what: string): [number, number] {
  const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(text);
  if (!match) throw new ScaleFinderError(`${what} must be a number or a range like "5-8", got ${JSON.stringify(text)}`);
  const a = Number(match[1]);
  const b = match[2] !== undefined ? Number(match[2]) : a;
  return a <= b ? [a, b] : [b, a];
}

/**
 * Whether frets `range` fit a scale chart, which shows the open strings
 * plus frets 1-5, or five frets starting anywhere higher up. The same
 * window computeFretRange (layout.ts) picks for notes that fill the range.
 */
export function fitsScaleChart([low, high]: FretRange): boolean {
  return high <= 5 || high - low <= 4;
}

// ---------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------

export interface ScaleFinderOptions {
  /** One note per string, low string first (as parseTuning returns). Default: standard. */
  tuning?: readonly string[];
  /** Default: every string, up to {@link MAX_STRING}. */
  strings?: StringRange;
  /** Default {@link DEFAULT_FRETS}. */
  frets?: FretRange;
  /** What each marker shows. Default "intervals". */
  labels?: ScaleLabels;
}

export interface ScaleFinderResult {
  scale: Scale;
  /** Low string first, then up the neck. */
  markers: NoteMarker[];
  /** "scale" when the frets fit a scale chart, otherwise "neck". */
  chart: "scale" | "neck";
  strings: StringRange;
  frets: FretRange;
}

export function findScaleNotes(scale: Scale, options: ScaleFinderOptions = {}): ScaleFinderResult {
  const tuning = options.tuning ?? DEFAULT_TUNING;
  const stringLimit = Math.min(tuning.length, MAX_STRING);
  const strings = options.strings ?? [1, stringLimit];
  const frets = options.frets ?? DEFAULT_FRETS;
  const labels = options.labels ?? "intervals";

  if (strings[0] < 1 || strings[1] > stringLimit) {
    throw new ScaleFinderError(
      tuning.length > MAX_STRING
        ? `strings must be within 1-${MAX_STRING}: scale charts only show the six highest strings`
        : `strings must be within 1-${stringLimit} for a ${tuning.length}-string tuning`,
    );
  }
  if (frets[1] > MAX_FRET) throw new ScaleFinderError(`frets must be within 0-${MAX_FRET}`);
  if (!SCALE_LABELS.includes(labels)) {
    throw new ScaleFinderError(`labels must be one of ${SCALE_LABELS.join(", ")}`);
  }

  const byPitch = new Map(scale.notes.map((n) => [n.pitch, n]));
  const markers: NoteMarker[] = [];
  for (let string = strings[1]; string >= strings[0]; string--) {
    const open = noteToSemitone(tuning[tuning.length - string]);
    for (let fret = frets[0]; fret <= frets[1]; fret++) {
      const note = byPitch.get(mod12(open + fret));
      if (note === undefined) continue;
      const marker: NoteMarker = { string: string as NoteMarker["string"], fret };
      if (labels === "intervals") marker.label = note.interval;
      else if (labels === "notes") marker.label = note.name;
      if (note.interval === "R") marker.className = "root";
      markers.push(marker);
    }
  }

  if (markers.length === 0) {
    throw new ScaleFinderError(
      `no notes of ${scaleTitle(scale)} fall on strings ${formatRange(strings)}, frets ${formatRange(frets)}`,
    );
  }
  return { scale, markers, chart: fitsScaleChart(frets) ? "scale" : "neck", strings, frets };
}

const formatRange = ([low, high]: [number, number]) => (low === high ? String(low) : `${low}-${high}`);

/** A title for the chart: "A minor pentatonic", or the list "A C D E G". */
export function scaleTitle(scale: Scale): string {
  return scale.name !== undefined ? `${scale.root} ${scale.name}` : scale.notes.map((n) => n.name).join(" ");
}

export interface ScaleDocumentOptions {
  /** The chart's title. Default: {@link scaleTitle}. Empty for none. */
  label?: string;
  /** Tuning notation as given, e.g. "DADGBE"; omit for standard tuning. */
  tuning?: string;
}

/**
 * The result as a FretCharts file: `type: scale`, or `type: neck` over
 * exactly the searched frets. `notes` uses the compact notation, one
 * "string:fret:label:className" entry per note.
 */
export function scaleDocument(result: ScaleFinderResult, options: ScaleDocumentOptions = {}): ScaleDocument | NeckDocument {
  const label = options.label ?? scaleTitle(result.scale);
  const common = {
    ...(label !== "" ? { label } : {}),
    ...(options.tuning !== undefined ? { tuning: options.tuning } : {}),
    notes: stringifyNoteMarkersCompact(result.markers),
  };
  return result.chart === "scale"
    ? { type: "scale", ...common }
    : { type: "neck", ...common, firstFret: result.frets[0], lastFret: result.frets[1] };
}
