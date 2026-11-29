#!/usr/bin/env node

/**
 * `fretcharts-scale`: finds every note of a scale within a range of
 * strings and frets (see ./scaleFinder) and draws them -- as a scale chart
 * when the frets fit one, otherwise as a neck diagram. Writes SVG to
 * stdout or --output; a .png --output rasterizes it, and a .yaml/.yml/.json
 * --output writes the `type: scale` or `type: neck` FretCharts file
 * instead. Same testability split as ./cli: `parseScaleArgs` and
 * `runScale` never touch `process.argv` or call `process.exit`.
 */

import { Command, CommanderError, InvalidArgumentError } from "commander";
import {
  DEFAULT_FRETS,
  SCALE_LABELS,
  SCALE_NAMES,
  ScaleFinderError,
  ScaleFinderOptions,
  ScaleLabels,
  findScaleNotes,
  parseRange,
  parseScale,
  scaleDocument,
} from "./scaleFinder";
import { buildDocument } from "./document";
import { isDocumentOutputPath, writeDocumentOutput, writeSvgOutput } from "./outputWriter";
import { TuningError, parseTuning } from "./tuning";
import { VERSION } from "./version";

export interface ScaleCliOptions {
  /** The scale description, its words joined back together. */
  scale: string;
  search: ScaleFinderOptions;
  /** The --tuning text as given, echoed into a FretCharts file; undefined for the default. */
  tuningText?: string;
  /** Chart title; undefined for the scale's own name, "" for none. */
  label?: string;
  output?: string;
}

const asArgumentError = (parse: (v: string) => [number, number]) => (v: string) => {
  try {
    return parse(v);
  } catch (err) {
    throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
  }
};

function buildProgram(): Command {
  return new Command()
    .name("fretcharts-scale")
    .description(
      "Draw every note of a scale within a range of strings and frets: a scale chart when the frets " +
        "fit one (five frets, or the open strings plus frets 1-5), otherwise a neck diagram.",
    )
    .version(VERSION)
    .argument(
      "<scale...>",
      'a tonic and scale name, e.g. "A minor pentatonic", or note names, e.g. "A C D E G" (the first is the root). ' +
        `Scale names: ${SCALE_NAMES.join(", ")}`,
    )
    .option(
      "--strings <range>",
      'strings to search, e.g. "1-4" (1 = highest). Default: all, up to six',
      asArgumentError((v) => parseRange(v, "--strings")),
    )
    .option(
      "--frets <range>",
      `frets to search, e.g. "5-8"; 0 includes the open strings. Default: ${DEFAULT_FRETS.join("-")}`,
      asArgumentError((v) => parseRange(v, "--frets")),
    )
    .option("--tuning <notation>", 'tuning notation, low string first, e.g. "DADGBE". Default: standard EADGBE')
    .option("--note-labels <kind>", `what each note shows: ${SCALE_LABELS.join(", ")} (default intervals)`)
    .option("--label <text>", "chart title. Default: the scale's name")
    .option("--no-label", "no chart title")
    .option(
      "--output <path>",
      "write to this file instead of stdout: .svg, .png, or .yaml/.yml/.json for a FretCharts file",
    )
    .exitOverride();
}

export function parseScaleArgs(argv: string[]): ScaleCliOptions {
  const program = buildProgram();
  program.parse(argv, { from: "user" });
  const opts = program.opts<{
    strings?: [number, number];
    frets?: [number, number];
    tuning?: string;
    noteLabels?: string;
    label?: string | false;
    output?: string;
  }>();

  if (opts.noteLabels !== undefined && !SCALE_LABELS.includes(opts.noteLabels as ScaleLabels)) {
    throw new InvalidArgumentError(
      `--note-labels must be one of ${SCALE_LABELS.join(", ")}, got ${JSON.stringify(opts.noteLabels)}`,
    );
  }

  return {
    scale: program.args.join(" "),
    tuningText: opts.tuning,
    label: opts.label === false ? "" : opts.label,
    output: opts.output,
    search: {
      tuning: opts.tuning !== undefined ? parseTuning(opts.tuning) : undefined,
      strings: opts.strings,
      frets: opts.frets,
      labels: opts.noteLabels as ScaleLabels | undefined,
    },
  };
}

export async function runScale(argv: string[]): Promise<number> {
  try {
    const options = parseScaleArgs(argv);
    const result = findScaleNotes(parseScale(options.scale), options.search);
    const doc = scaleDocument(result, { label: options.label, tuning: options.tuningText });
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
    if (err instanceof ScaleFinderError || err instanceof TuningError || err instanceof InvalidArgumentError) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

/* istanbul ignore next -- exercised via subprocess/manual smoke tests only */
if (require.main === module) {
  runScale(process.argv.slice(2)).then((code) => process.exit(code));
}
