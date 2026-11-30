#!/usr/bin/env node

/**
 * `fretcharts-chord`: finds every playable voicing of a chord within a
 * range of strings and frets (see ./chordFinder) and draws them as a chord
 * grid. Writes SVG to stdout or --output; a .png --output rasterizes it, a
 * .csv --output writes the bulk-mode CSV, and a .yaml/.yml/.json --output
 * writes the `type: chords` FretCharts file instead. Same testability
 * split as ./cli: `parseChordArgs` and `runChord` never touch
 * `process.argv` or call `process.exit`.
 */

import * as fs from "fs";
import * as path from "path";
import { Command, CommanderError, InvalidArgumentError } from "commander";
import {
  ChordFinderError,
  ChordFinderOptions,
  DEFAULT_COLUMNS,
  DEFAULT_FRETS,
  DEFAULT_MAX_SPAN,
  MAX_SPAN,
  chordFinderDocument,
  findChordVoicings,
} from "./chordFinder";
import { ChordSymbolError, parseChordSymbol } from "./chordSymbol";
import { parseRange } from "./scaleFinder";
import { buildDocument } from "./document";
import { isDocumentOutputPath, writeDocumentOutput, writeSvgOutput } from "./outputWriter";
import { TuningError, parseTuning } from "./tuning";
import { VERSION } from "./version";

export interface ChordCliOptions {
  chord: string;
  search: ChordFinderOptions;
  /** The --tuning text as given, echoed into the output; undefined for the default. */
  tuningText?: string;
  /** Grid title; undefined for the chord symbol, "" for none. */
  label?: string;
  columns?: number;
  output?: string;
}

const asArgumentError = (parse: (v: string) => [number, number]) => (v: string) => {
  try {
    return parse(v);
  } catch (err) {
    throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
  }
};

function parseInteger(value: string, what: string, min: number): number {
  if (!/^\d+$/.test(value.trim()) || Number(value) < min) {
    throw new InvalidArgumentError(`${what} must be an integer of at least ${min}, got ${JSON.stringify(value)}`);
  }
  return Number(value);
}

function buildProgram(): Command {
  return new Command()
    .name("fretcharts-chord")
    .description(
      "Find every playable voicing of a chord within a range of strings and frets, and draw them as a chord grid.",
    )
    .version(VERSION)
    .argument(
      "<chord>",
      'a chord symbol, e.g. "C", "F#m7", "Bbmaj7" (supported: maj, m, dim, aug, sus2, sus4, 6, m6, 7, maj7, m7, m7b5, dim7, add9)',
    )
    .option(
      "--strings <range>",
      'strings to search, e.g. "1-4" (1 = highest). Default: all',
      asArgumentError((v) => parseRange(v, "--strings")),
    )
    .option(
      "--frets <range>",
      `frets to search, e.g. "5-8"; 0 includes the open strings. Default: ${DEFAULT_FRETS.join("-")}`,
      asArgumentError((v) => parseRange(v, "--frets")),
    )
    .option("--max-span <frets>", `largest fret span of the fretted notes, inclusive, up to ${MAX_SPAN} (default ${DEFAULT_MAX_SPAN})`, (v) =>
      parseInteger(v, "--max-span", 1),
    )
    .option("--adjacent", "sounding strings must be adjacent: no muted strings inside the chord")
    .option(
      "--min-fretted <count>",
      "at least this many fretted (not open) notes; set it to the string count to find chop chords",
      (v) => parseInteger(v, "--min-fretted", 0),
    )
    .option("--root-bass", "the lowest note must be the root")
    .option("--tuning <notation>", 'tuning notation, low string first, e.g. "DADGBE". Default: standard EADGBE')
    .option("--label <text>", "grid title. Default: the chord symbol")
    .option("--no-label", "no grid title")
    .option("--columns <count>", `charts per row (default ${DEFAULT_COLUMNS})`, (v) => parseInteger(v, "--columns", 1))
    .option(
      "--output <path>",
      "write to this file instead of stdout: .svg, .png, .csv for a bulk-mode CSV, or .yaml/.yml/.json for a FretCharts file",
    )
    .exitOverride();
}

export function parseChordArgs(argv: string[]): ChordCliOptions {
  const program = buildProgram();
  program.parse(argv, { from: "user" });
  const opts = program.opts<{
    strings?: [number, number];
    frets?: [number, number];
    maxSpan?: number;
    adjacent?: boolean;
    minFretted?: number;
    rootBass?: boolean;
    tuning?: string;
    label?: string | false;
    columns?: number;
    output?: string;
  }>();

  return {
    chord: program.args[0],
    tuningText: opts.tuning,
    label: opts.label === false ? "" : opts.label,
    columns: opts.columns,
    output: opts.output,
    search: {
      tuning: opts.tuning !== undefined ? parseTuning(opts.tuning) : undefined,
      strings: opts.strings,
      frets: opts.frets,
      maxSpan: opts.maxSpan,
      adjacent: opts.adjacent,
      minFretted: opts.minFretted,
      rootInBass: opts.rootBass,
    },
  };
}

export async function runChord(argv: string[]): Promise<number> {
  try {
    const options = parseChordArgs(argv);
    const result = findChordVoicings(parseChordSymbol(options.chord), options.search);
    const doc = chordFinderDocument(result, {
      label: options.label,
      tuning: options.tuningText,
      columns: options.columns,
    });
    if (options.output !== undefined && path.extname(options.output).toLowerCase() === ".csv") {
      fs.writeFileSync(options.output, doc.csv as string);
      return 0;
    }
    if (isDocumentOutputPath(options.output)) {
      return writeDocumentOutput(doc, options.output);
    }
    const { svg } = buildDocument(doc, process.cwd());
    return await writeSvgOutput(svg, options.output);
  } catch (err) {
    // InvalidArgumentError is a CommanderError too, but only Commander's
    // own errors have already been printed.
    if (err instanceof CommanderError && !(err instanceof InvalidArgumentError)) {
      return err.exitCode;
    }
    if (
      err instanceof ChordFinderError ||
      err instanceof ChordSymbolError ||
      err instanceof TuningError ||
      err instanceof InvalidArgumentError
    ) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

/* istanbul ignore next -- exercised via subprocess/manual smoke tests only */
if (require.main === module) {
  runChord(process.argv.slice(2)).then((code) => process.exit(code));
}
