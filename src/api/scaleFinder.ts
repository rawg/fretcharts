/**
 * /scale-finder -- finds a scale's notes within a range of strings and
 * frets (see src/scaleFinder.ts) and draws them: a scale chart when the
 * frets fit one, otherwise a neck diagram. The response adds `scaleFinder`,
 * the chart's fields and markers, so the UI can hand them to the Scale box or
 * Fretboard tab the way Triads hands its CSV to Chord grid.
 *
 * Like /triads, `stylesheet` and `defs` are raw text, never paths.
 */

import { buildDocument } from "../document";
import { parseTuning } from "../tuning";
import { SCALE_LABELS, ScaleLabels, findScaleNotes, parseRange, parseScale, scaleDocument } from "../scaleFinder";
import { ok, invalid, ApiResult } from "./result";

/** Defensive bound on the scale text, which is a few words or notes. */
const MAX_SCALE_LENGTH = 200;

interface ScaleFinderRequestBody {
  /** "A minor pentatonic", or note names like "A C D E G". */
  scale?: unknown;
  /** "1-4" or "3"; blank for all strings. */
  strings?: unknown;
  /** "5-8"; blank for 0-12. */
  frets?: unknown;
  tuning?: unknown;
  /** "intervals" (default), "notes", or "none". */
  noteLabels?: unknown;
  /** The chart's title; blank for the scale's name. */
  label?: unknown;
  stylesheet?: unknown;
  defs?: unknown;
}

const isString = (v: unknown): v is string => typeof v === "string";
const nonEmpty = (v: unknown): string | undefined => (isString(v) && v.trim() !== "" ? v.trim() : undefined);

export function handleScaleFinder(body: unknown): ApiResult {
  if (typeof body !== "object" || body === null) {
    return invalid("request body must be a JSON object");
  }
  const req = body as ScaleFinderRequestBody;

  if (!isString(req.scale) || req.scale.trim() === "") {
    return invalid('scale is required, e.g. "A minor pentatonic" or "A C D E G"');
  }
  if (req.scale.length > MAX_SCALE_LENGTH) {
    return invalid(`scale is too long (the maximum is ${MAX_SCALE_LENGTH} characters)`);
  }
  for (const field of ["strings", "frets", "tuning", "noteLabels", "label", "stylesheet", "defs"] as const) {
    if (req[field] !== undefined && !isString(req[field])) {
      return invalid(`${field} must be a string`);
    }
  }
  const noteLabels = nonEmpty(req.noteLabels);
  if (noteLabels !== undefined && !SCALE_LABELS.includes(noteLabels as ScaleLabels)) {
    return invalid(`noteLabels must be one of ${SCALE_LABELS.join(", ")}`);
  }

  const tuning = nonEmpty(req.tuning);
  const strings = nonEmpty(req.strings);
  const frets = nonEmpty(req.frets);
  const result = findScaleNotes(parseScale(req.scale), {
    tuning: tuning !== undefined ? parseTuning(tuning) : undefined,
    strings: strings !== undefined ? parseRange(strings, "strings") : undefined,
    frets: frets !== undefined ? parseRange(frets, "frets") : undefined,
    labels: noteLabels as ScaleLabels | undefined,
  });
  const doc = scaleDocument(result, { label: nonEmpty(req.label), tuning });
  const stylesheet = nonEmpty(req.stylesheet);
  const defs = nonEmpty(req.defs);
  const { svg, warnings } = buildDocument(
    { ...doc, ...(stylesheet !== undefined ? { stylesheet } : {}), ...(defs !== undefined ? { defs } : {}) },
    ".",
  );

  return ok({
    svg,
    warnings,
    scaleFinder: {
      chart: result.chart,
      ...(doc.label !== undefined ? { label: doc.label } : {}),
      ...(tuning !== undefined ? { tuning } : {}),
      notes: result.markers,
      ...(result.chart === "neck" ? { firstFret: result.frets[0], lastFret: result.frets[1] } : {}),
    },
  });
}
