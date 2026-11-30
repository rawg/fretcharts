/**
 * /song -- converts a chords-over-lyrics song sheet (see src/songsheet.ts)
 * to LaTeX, ChordPro, or chords-over-lyrics text for the web UI's Song sheet tab. It also returns the song laid out
 * as a sheet (see songSheet) for the tab's printable preview. Unlike the other
 * handlers there's no SVG, so it has its own result type and isn't routed
 * through ./index's `handleRequest` (whose RenderOutput always carries
 * one); src/browser/engine.ts exposes it directly.
 *
 * Capo and meter arrive as the text the user typed, so the messages for
 * bad values match fretcharts-song's.
 */

import type { Accidental } from "../tuning";
import {
  ConvertSongOptions,
  SongSheetError,
  parseCapo,
  parseMeter,
  parseSongText,
  SongSheet,
  songChords,
  songSheet,
  songToChordPro,
  songToLatex,
  songToText,
  transposeSong,
  triadChords,
  withMeta,
} from "../songsheet";

/** Defensive bound on the text the UI sends. */
const MAX_TEXT_LENGTH = 200_000;

export interface SongRequestBody {
  text?: unknown;
  format?: unknown;
  title?: unknown;
  artist?: unknown;
  capo?: unknown;
  meter?: unknown;
  transpose?: unknown;
  accidentals?: unknown;
}

export interface SongOutput {
  /** The LaTeX, ChordPro, or chords-over-lyrics text. */
  output: string;
  format: "latex" | "chordpro" | "text";
  /** The title used: the request's, else the text's "# Title" line. */
  title?: string;
  /** Distinct chords after transposing, in order of first appearance. */
  chords: string[];
  /** `chords` split for the Triads tab (see triadChords). */
  triadChords: string[];
  skippedTriadChords: string[];
  /** The song laid out for the Song sheet tab's preview (see songSheet). */
  sheet: SongSheet;
}

export type SongResult = { ok: true; data: SongOutput } | { ok: false; error: string };

const optionalText = (v: unknown, field: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new SongSheetError(`${field} must be a string`);
  return v.trim() === "" ? undefined : v.trim();
};

export function handleSong(body: unknown): SongResult {
  try {
    if (typeof body !== "object" || body === null) {
      return { ok: false, error: "request body must be a JSON object" };
    }
    const req = body as SongRequestBody;
    if (typeof req.text !== "string") return { ok: false, error: "text is required and must be a string" };
    if (req.text.length > MAX_TEXT_LENGTH) {
      return { ok: false, error: `the song is too long (${req.text.length} characters; the maximum is ${MAX_TEXT_LENGTH})` };
    }
    const format = req.format ?? "latex";
    if (format !== "latex" && format !== "chordpro" && format !== "text") {
      return { ok: false, error: 'format must be "latex", "chordpro", or "text"' };
    }
    if (req.transpose !== undefined && !(typeof req.transpose === "number" && Number.isInteger(req.transpose))) {
      return { ok: false, error: "transpose must be a whole number of half steps" };
    }
    if (req.accidentals !== undefined && req.accidentals !== "sharp" && req.accidentals !== "flat") {
      return { ok: false, error: 'accidentals must be "sharp" or "flat"' };
    }

    // A number from a FretCharts file, or the text typed into the form.
    const capo = typeof req.capo === "number" ? String(req.capo) : optionalText(req.capo, "capo");
    const meter = optionalText(req.meter, "meter");
    const meta: ConvertSongOptions = {
      title: optionalText(req.title, "title"),
      artist: optionalText(req.artist, "artist"),
      capo: capo !== undefined ? parseCapo(capo) : undefined,
      meter: meter !== undefined ? parseMeter(meter) : undefined,
    };

    let song = withMeta(parseSongText(req.text), meta);
    if (req.transpose) song = transposeSong(song, req.transpose, req.accidentals as Accidental | undefined);
    const chords = songChords(song);
    const triads = triadChords(chords);
    return {
      ok: true,
      data: {
        output: format === "latex" ? songToLatex(song) : format === "chordpro" ? songToChordPro(song) : songToText(song),
        format,
        ...(song.title !== undefined ? { title: song.title } : {}),
        chords,
        triadChords: triads.chords,
        skippedTriadChords: triads.skipped,
        sheet: songSheet(song),
      },
    };
  } catch (err) {
    if (err instanceof SongSheetError) return { ok: false, error: err.message };
    console.error(err);
    return { ok: false, error: "Couldn't convert the song." };
  }
}
