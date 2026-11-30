#!/usr/bin/env node

/**
 * `fretcharts-song`: converts a chords-over-lyrics text file (see
 * ./songsheet) to LaTeX for the `songs` package, to ChordPro, or to a list
 * of its chords. A .yaml/.yml/.json input is read as a `type: song`
 * FretCharts file, and a .yaml/.yml/.json --output writes one (see
 * ./document). Same testability split as ./cli: `parseSongArgs` and
 * `runSong` never touch `process.argv` or call `process.exit`.
 */

import * as fs from "fs";
import { Command, CommanderError, InvalidArgumentError } from "commander";
import {
  ConvertSongOptions,
  SONG_FORMATS,
  SongFormat,
  SongSheetError,
  formatMeter,
  parseCapo,
  parseMeter,
  songFormatForPath,
} from "./songsheet";
import { SongDocument, parseDocumentWithWarnings, songDocumentText } from "./document";
import { isDocumentOutputPath, writeDocumentOutput } from "./outputWriter";
import { TuningError } from "./tuning";
import { VERSION } from "./version";

export interface SongCliOptions {
  /** Input path; undefined or "-" reads stdin. */
  input?: string;
  convert: ConvertSongOptions;
  output?: string;
}

function asInvalidArgument<T>(parse: (v: string) => T): (v: string) => T {
  return (value) => {
    try {
      return parse(value);
    } catch (err) {
      throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
    }
  };
}

function parseTranspose(value: string): number {
  if (!/^\s*[+-]?\d+\s*$/.test(value)) {
    throw new InvalidArgumentError(`--transpose must be a whole number of half steps, got ${JSON.stringify(value)}`);
  }
  return Number(value);
}

function buildProgram(): Command {
  return new Command()
    .name("fretcharts-song")
    .description(
      "Convert a song (chords over lyrics, ChordPro, or songs-package LaTeX) to LaTeX, ChordPro, " +
        "or chords-over-lyrics text, or list the chords it uses.",
    )
    .version(VERSION)
    .argument("[file]", 'song file (chords over lyrics, ChordPro, or LaTeX), or a type: song .yaml/.json file; omit or use "-" to read text from stdin')
    .option(
      "--format <format>",
      `output format: ${SONG_FORMATS.join(", ")}. Default: from --output's extension (.tex, .cho, .txt), else latex`,
    )
    .option("--title <title>", 'song title; overrides a "# Title" line in the input')
    .option("--artist <artist>", "artist or composer")
    .option("--capo <fret>", "capo fret", asInvalidArgument(parseCapo))
    .option("--meter <meter>", 'time signature, e.g. "3/4"', asInvalidArgument(parseMeter))
    .option("--transpose <n>", "move every chord by n half steps (negative = down)", parseTranspose)
    .option("--accidentals <kind>", '"sharp" or "flat" for transposed chords. Default: guessed from the new key')
    .option("--output <path>", "write to this file instead of stdout; .yaml/.yml/.json writes a type: song FretCharts file")
    .exitOverride();
}

export function parseSongArgs(argv: string[]): SongCliOptions {
  const program = buildProgram();
  program.parse(argv, { from: "user" });
  const opts = program.opts<{
    format?: string;
    title?: string;
    artist?: string;
    capo?: number;
    meter?: ConvertSongOptions["meter"];
    transpose?: number;
    accidentals?: string;
    output?: string;
  }>();

  if (opts.format !== undefined && !SONG_FORMATS.includes(opts.format as SongFormat)) {
    throw new InvalidArgumentError(`--format must be one of ${SONG_FORMATS.join(", ")}, got ${JSON.stringify(opts.format)}`);
  }
  if (opts.accidentals !== undefined && opts.accidentals !== "sharp" && opts.accidentals !== "flat") {
    throw new InvalidArgumentError(`--accidentals must be "sharp" or "flat", got ${JSON.stringify(opts.accidentals)}`);
  }

  return {
    input: program.args[0],
    output: opts.output,
    convert: {
      format: opts.format as SongFormat | undefined,
      title: opts.title,
      artist: opts.artist,
      capo: opts.capo,
      meter: opts.meter,
      transpose: opts.transpose,
      accidental: opts.accidentals as ConvertSongOptions["accidental"],
    },
  };
}

/** Trailing spaces never matter to the parser, and they'd keep YAML from writing the text as a readable block. */
function trimLineEnds(text: string): string {
  return text.replace(/[ \t]+(?=\r?\n|$)/g, "");
}

/**
 * The input as a song document -- read from a type: song file, or wrapped
 * around plain text -- with every flag given taking precedence over the
 * file's own fields.
 */
function loadSongDocument(options: SongCliOptions, readStdin: () => string): SongDocument {
  const fromStdin = options.input === undefined || options.input === "-";
  const raw = fromStdin ? readStdin() : fs.readFileSync(options.input as string, "utf8");

  let doc: SongDocument;
  if (!fromStdin && isDocumentOutputPath(options.input)) {
    const { doc: parsed, warnings } = parseDocumentWithWarnings(raw);
    for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
    if (parsed.type !== "song") {
      throw new SongSheetError(`${options.input} is a type: ${parsed.type} FretCharts file, not a song (type: song)`);
    }
    doc = parsed;
  } else {
    doc = { type: "song", text: trimLineEnds(raw) };
  }

  const c = options.convert;
  if (c.title !== undefined) doc.title = c.title;
  if (c.artist !== undefined) doc.artist = c.artist;
  if (c.capo !== undefined) doc.capo = c.capo;
  if (c.meter !== undefined) doc.meter = formatMeter(c.meter);
  if (c.transpose !== undefined) doc.transpose = c.transpose;
  if (c.accidental !== undefined) doc.accidentals = c.accidental;
  if (c.format !== undefined) doc.format = c.format;
  return doc;
}

export async function runSong(argv: string[], readStdin: () => string = () => fs.readFileSync(0, "utf8")): Promise<number> {
  try {
    const options = parseSongArgs(argv);
    const doc = loadSongDocument(options, readStdin);
    const output = options.output ?? doc.output;
    if (isDocumentOutputPath(output)) {
      return writeDocumentOutput(doc, output);
    }

    const result = songDocumentText(doc, options.convert.format ?? songFormatForPath(output));
    if (output !== undefined) {
      fs.writeFileSync(output, result);
    } else {
      process.stdout.write(result);
    }
    return 0;
  } catch (err) {
    // InvalidArgumentError is a CommanderError, but one only our own checks
    // in parseSongArgs throw directly -- Commander hasn't printed it.
    if (err instanceof CommanderError && !(err instanceof InvalidArgumentError)) {
      // Commander already printed its own message.
      return err.exitCode;
    }
    if (err instanceof SongSheetError || err instanceof TuningError || err instanceof InvalidArgumentError) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

/* istanbul ignore next -- exercised via subprocess/manual smoke tests only */
if (require.main === module) {
  runSong(process.argv.slice(2)).then((code) => process.exit(code));
}
