#!/usr/bin/env node

/**
 * `fretcharts-song`: converts a chords-over-lyrics text file (see
 * ./songsheet) to LaTeX for the `songs` package, to ChordPro, or to a list
 * of its chords. Same testability split as ./cli: `parseSongArgs` and
 * `runSong` never touch `process.argv` or call `process.exit`.
 */

import * as fs from "fs";
import { Command, CommanderError, InvalidArgumentError } from "commander";
import { ConvertSongOptions, SONG_FORMATS, SongFormat, SongSheetError, convertSong, parseCapo, parseMeter } from "./songsheet";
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
      "Convert a chords-over-lyrics text file to LaTeX (for the songs package) or ChordPro, " +
        "or list the chords it uses.",
    )
    .version(VERSION)
    .argument("[file]", 'chords-over-lyrics text file; omit or use "-" to read stdin')
    .option("--format <format>", `output format: ${SONG_FORMATS.join(", ")} (default latex)`)
    .option("--title <title>", 'song title; overrides a "# Title" line in the input')
    .option("--artist <artist>", "artist or composer")
    .option("--capo <fret>", "capo fret", asInvalidArgument(parseCapo))
    .option("--meter <meter>", 'time signature, e.g. "3/4"', asInvalidArgument(parseMeter))
    .option("--transpose <n>", "move every chord by n half steps (negative = down)", parseTranspose)
    .option("--accidentals <kind>", '"sharp" or "flat" for transposed chords. Default: guessed from the new key')
    .option("--output <path>", "write to this file instead of stdout")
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

export async function runSong(argv: string[], readStdin: () => string = () => fs.readFileSync(0, "utf8")): Promise<number> {
  try {
    const options = parseSongArgs(argv);
    const text = options.input === undefined || options.input === "-" ? readStdin() : fs.readFileSync(options.input, "utf8");
    const result = convertSong(text, options.convert);
    if (options.output !== undefined) {
      fs.writeFileSync(options.output, result);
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
