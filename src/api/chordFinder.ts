/**
 * /chord-finder -- finds every playable voicing of a chord within a range
 * of strings and frets (see src/chordFinder.ts) and renders them as a
 * bulk-style grid. The response adds the generated bulk-mode `csv`, as
 * /triads does, so the UI can show, download, or hand it to the Chord
 * sheet tab.
 *
 * An open-ended search can turn up hundreds of voicings, so the grid stops
 * at MAX_VOICINGS with a warning; the CLI has no such cap.
 *
 * Like /triads, `stylesheet` and `defs` are raw text, never paths.
 */

import { buildBulkGrid } from "../bulk";
import { parseChordSymbol } from "../chordSymbol";
import { parseTuning } from "../tuning";
import { parseRange } from "../scaleFinder";
import { DEFAULT_COLUMNS, chordFinderDocument, findChordVoicings } from "../chordFinder";
import { ok, invalid, gridParts, ApiResult } from "./result";

export const MAX_VOICINGS = 120;

interface ChordFinderRequestBody {
  /** A chord symbol, e.g. "F#m7". */
  chord?: unknown;
  /** "1-4" or "3"; blank for all strings. */
  strings?: unknown;
  /** "5-8"; blank for 0-12. */
  frets?: unknown;
  maxSpan?: unknown;
  adjacent?: unknown;
  minFretted?: unknown;
  rootInBass?: unknown;
  tuning?: unknown;
  /** The grid's title; blank for the chord symbol. */
  label?: unknown;
  columns?: unknown;
  stylesheet?: unknown;
  defs?: unknown;
}

const isString = (v: unknown): v is string => typeof v === "string";
const nonEmpty = (v: unknown): string | undefined => (isString(v) && v.trim() !== "" ? v.trim() : undefined);
const isInt = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

export function handleChordFinder(body: unknown): ApiResult {
  if (typeof body !== "object" || body === null) {
    return invalid("request body must be a JSON object");
  }
  const req = body as ChordFinderRequestBody;

  if (!isString(req.chord) || req.chord.trim() === "") {
    return invalid('chord is required, e.g. "C" or "F#m7"');
  }
  for (const field of ["strings", "frets", "tuning", "label", "stylesheet", "defs"] as const) {
    if (req[field] !== undefined && !isString(req[field])) {
      return invalid(`${field} must be a string`);
    }
  }
  for (const field of ["adjacent", "rootInBass"] as const) {
    if (req[field] !== undefined && typeof req[field] !== "boolean") {
      return invalid(`${field} must be true or false`);
    }
  }
  if (req.maxSpan !== undefined && !isInt(req.maxSpan, 1)) return invalid("maxSpan must be a positive integer");
  if (req.minFretted !== undefined && !isInt(req.minFretted, 0)) {
    return invalid("minFretted must be a non-negative integer");
  }
  if (req.columns !== undefined && !isInt(req.columns, 1)) return invalid("columns must be a positive integer");

  const tuning = nonEmpty(req.tuning);
  const strings = nonEmpty(req.strings);
  const frets = nonEmpty(req.frets);
  const result = findChordVoicings(parseChordSymbol(req.chord), {
    tuning: tuning !== undefined ? parseTuning(tuning) : undefined,
    strings: strings !== undefined ? parseRange(strings, "strings") : undefined,
    frets: frets !== undefined ? parseRange(frets, "frets") : undefined,
    maxSpan: req.maxSpan,
    adjacent: req.adjacent as boolean | undefined,
    minFretted: req.minFretted,
    rootInBass: req.rootInBass as boolean | undefined,
  });

  const warnings: string[] = [];
  const found = result.voicings.length;
  if (found > MAX_VOICINGS) {
    warnings.push(
      `Found ${found} voicings; showing the first ${MAX_VOICINGS}. Narrow the strings or frets, or add constraints, to see the rest.`,
    );
    result.voicings = result.voicings.slice(0, MAX_VOICINGS);
  }

  const doc = chordFinderDocument(result, {
    label: nonEmpty(req.label),
    tuning,
    columns: isInt(req.columns, 1) ? req.columns : DEFAULT_COLUMNS,
  });
  const csv = doc.csv as string;
  const grid = buildBulkGrid(csv, { defsText: nonEmpty(req.defs) }, doc.columns as number, doc.collectionLabel, nonEmpty(req.stylesheet));

  return ok({ svg: grid.svg, csv, warnings, grid: gridParts(grid) });
}
