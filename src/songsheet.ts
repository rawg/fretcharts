/**
 * Song sheets: plain-text "chords over lyrics" (or ChordPro or `songs`
 * LaTeX, see {@link parseChordPro} and {@link parseSongsLatex}) -> a
 * structured {@link Song} -> LaTeX (for the `songs` package) or ChordPro.
 *
 * The input is the format most chord sites and notebooks use:
 *
 *     # Will the Circle Be Unbroken?
 *     [Verse 1]
 *     G                           G7
 *     There are loved ones in the glory,
 *
 *     [Chorus]
 *     ...
 *
 * - `# Title` sets the title (the first one wins). `# Artist: ...`,
 *   `# Capo: 2`, and `# Time: 3/4` (or `# Meter: 3/4`) set the rest of
 *   the metadata; a capo or time that doesn't parse is ignored.
 * - `[Label]` on its own line starts a section. Labels starting with
 *   "chorus" or "refrain" make a chorus, "bridge" a bridge, and anything
 *   else ("Verse 2", "Intro", "Outro") a verse. A chorus header with no
 *   lines under it means "repeat the chorus here".
 * - A line where every word is a chord symbol is a chord line. Its chords
 *   attach to the next line at the columns they sit over. A chord line with
 *   no lyric line after it (an intro, an instrumental break, the last line)
 *   is kept as a chord-only line.
 * - A blank line ends the current section, so verses separated by blank
 *   lines come out as separate verses even without headers. Content before
 *   any header is an unlabeled verse.
 *
 * Tabs expand to 8-column stops before chords are lined up.
 */

import { semitoneToNoteName, noteToSemitone, Accidental } from "./tuning";
import { parseChordSymbol } from "./chordSymbol";

/** The input or an option (capo, meter, transpose) is invalid. */
export class SongSheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SongSheetError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type SectionKind = "verse" | "chorus" | "bridge";

/** A chord and the column (0-based, tabs expanded) it sits over. */
export interface ChordPlacement {
  chord: string;
  column: number;
}

/** One line of a section. A chord-only line has `lyrics: ""`. */
export interface SongLine {
  lyrics: string;
  chords: ChordPlacement[];
}

export interface SongSection {
  kind: SectionKind;
  /** The header's text as written, e.g. "Verse 1"; absent for unlabeled sections. */
  label?: string;
  lines: SongLine[];
}

export interface Meter {
  beats: number;
  unit: number;
}

export interface SongMeta {
  title?: string;
  artist?: string;
  /** Capo fret; 0 or absent means no capo. */
  capo?: number;
  meter?: Meter;
}

export interface Song extends SongMeta {
  sections: SongSection[];
}

export type SongFormat = "latex" | "chordpro" | "text" | "chords";

export const SONG_FORMATS: readonly SongFormat[] = ["latex", "chordpro", "text", "chords"];

const FORMAT_FOR_EXTENSION: Record<string, SongFormat> = {
  ".tex": "latex",
  ".latex": "latex",
  ".cho": "chordpro",
  ".chordpro": "chordpro",
  ".chopro": "chordpro",
  ".crd": "chordpro",
  ".txt": "text",
};

/** The format an output path's extension asks for (".tex" -> latex, ".cho" -> chordpro, ".txt" -> text), or undefined. */
export function songFormatForPath(outputPath: string | undefined): SongFormat | undefined {
  const match = outputPath !== undefined ? /\.[^./\\]+$/.exec(outputPath) : null;
  return match !== null ? FORMAT_FOR_EXTENSION[match[0].toLowerCase()] : undefined;
}

/** Writes a {@link Meter} back as "3/4". */
export function formatMeter(meter: Meter): string {
  return `${meter.beats}/${meter.unit}`;
}

// ---------------------------------------------------------------------------
// Chord recognition
// ---------------------------------------------------------------------------

const ROOT = "[A-G][#b]?";
const QUALITY = "(?:maj|min|dim|aug|[Mm]|Δ|ø|°|\\+|-)?";
const EXTENSION = "(?:6\\/9|69|13|11|9|7|6|5|4|2)?";
const MODIFIER = "(?:sus[24]?|add(?:2|4|9|11|13)|[Mm]aj(?:7|9|11|13)|[b#](?:5|9|11|13)|\\([#b0-9a-zA-Z,\\s]+\\))";
const BASS = `(?:\\/${ROOT})?`;
const CHORD_SYMBOL = new RegExp(`^(?:N\\.?C\\.?|${ROOT}${QUALITY}${EXTENSION}${MODIFIER}*${BASS})$`);

/**
 * True for a token that reads as a chord symbol: a root, an optional
 * quality, extension, and alterations, and an optional slash bass -- "G",
 * "F#m7", "Bm7b5", "Cadd9", "D7sus4", "Am/G", "C6/9" -- or "N.C." (no
 * chord). Broader than {@link parseChordSymbol}, which only accepts what
 * a triad can play; this only has to tell chord lines from lyric lines.
 */
export function isChordSymbol(token: string): boolean {
  return CHORD_SYMBOL.test(token);
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(8 - (out.length % 8));
    else out += ch;
  }
  return out;
}

/** The line's chords and their columns, or null if any word isn't a chord. */
function chordLine(line: string): ChordPlacement[] | null {
  const chords: ChordPlacement[] = [];
  for (const match of line.matchAll(/\S+/g)) {
    if (!isChordSymbol(match[0])) return null;
    chords.push({ chord: match[0], column: match.index ?? 0 });
  }
  return chords.length > 0 ? chords : null;
}

function sectionKind(label: string): SectionKind {
  const lower = label.trim().toLowerCase();
  if (lower.startsWith("chorus") || lower.startsWith("refrain")) return "chorus";
  if (lower.startsWith("bridge")) return "bridge";
  return "verse";
}

/**
 * Parses a song into a {@link Song}: ChordPro if {@link looksLikeChordPro}
 * says so (see {@link parseChordPro}), chords-over-lyrics text otherwise.
 */
export function parseSongText(text: string): Song {
  // LaTeX first: its \[G] chords would also pass for ChordPro's [G].
  if (looksLikeSongsLatex(text)) return parseSongsLatex(text);
  return looksLikeChordPro(text) ? parseChordPro(text) : parseChordsOverLyrics(text);
}

// ---------------------------------------------------------------------------
// LaTeX input (the `songs` package)
// ---------------------------------------------------------------------------

/**
 * True if the text reads as LaTeX for the `songs` package: it has a
 * `\beginsong`, `\beginverse`, or `\beginchorus`, or a `\[G]` chord.
 */
export function looksLikeSongsLatex(text: string): boolean {
  return /\\begin(?:song|verse|chorus)(?![A-Za-z])|\\\[[^\]]*\]/.test(text);
}

const LATEX_WORDS: Record<string, string> = {
  textbackslash: "\\",
  textasciitilde: "~",
  textasciicircum: "^",
  ldots: "...",
  dots: "...",
};

/** The `{...}` group starting at `text[start]` (which must be "{"): its contents and the index just past it, or null if unbalanced. */
function bracedGroup(text: string, start: number): { content: string; end: number } | null {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return { content: text.slice(start + 1, i), end: i + 1 };
  }
  return null;
}

/**
 * A line of `songs` LaTeX as a {@link SongLine}: `\[G]` chords placed at
 * their columns, `^` taking the next chord from `replay` (the package's
 * "same chord as in the first verse"), escapes undone, `%` comments
 * dropped, `\rep{2}` written "(x2)", and any other command dropped but its
 * braced argument's text kept (`\emph{word}` -> "word").
 */
function latexLine(line: string, replay: () => string | undefined): SongLine {
  const chords: ChordPlacement[] = [];
  let lyrics = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "%") break;
    if (ch === "{" || ch === "}") {
      i++;
    } else if (ch === "~") {
      lyrics += " ";
      i++;
    } else if (ch === "^") {
      const chord = replay();
      if (chord !== undefined) chords.push({ chord, column: lyrics.length });
      i++;
    } else if (/\s/.test(ch)) {
      // LaTeX reads a run of spaces as one, and none at the start of a line.
      if ((lyrics !== "" || chords.length > 0) && !lyrics.endsWith(" ")) lyrics += " ";
      i++;
    } else if (ch !== "\\") {
      lyrics += ch;
      i++;
    } else if (line[i + 1] === "[") {
      const close = line.indexOf("]", i + 2);
      const end = close === -1 ? line.length : close;
      // The package writes a flat as "&" inside a chord.
      const chord = line.slice(i + 2, end).trim().replace(/&/g, "b");
      if (chord !== "") chords.push({ chord, column: lyrics.length });
      i = end + 1;
    } else if (line[i + 1] === "\\") {
      i += 2; // A forced line break: the line ends here anyway.
    } else if (/[^A-Za-z]/.test(line[i + 1] ?? "")) {
      lyrics += line[i + 1] ?? "";
      i += 2;
    } else {
      const name = /^[A-Za-z]+/.exec(line.slice(i + 1))?.[0] ?? "";
      i += 1 + name.length;
      if (line[i] === "*") i++;
      if (name === "rep") {
        const group = line[i] === "{" ? bracedGroup(line, i) : null;
        if (group !== null) {
          lyrics += `${lyrics === "" || lyrics.endsWith(" ") ? "" : " "}(x${group.content.trim()})`;
          i = group.end;
        }
      } else if (name in LATEX_WORDS) {
        lyrics += LATEX_WORDS[name];
        if (line.startsWith("{}", i)) i += 2;
      } else if (name === "lrep" || name === "rrep") {
        lyrics += name === "lrep" ? "|: " : " :|";
      }
      // Any other command: its arguments' text is read as ordinary text.
    }
  }
  lyrics = lyrics.trimEnd();
  return { lyrics: lyrics.trim() === "" ? "" : lyrics, chords };
}

/** Text from LaTeX with no chords in it (a title or an artist), escapes undone and whitespace collapsed. */
function latexText(text: string): string {
  return latexLine(text, () => undefined).lyrics.trim();
}

/**
 * Parses LaTeX for the `songs` package (https://songs.sourceforge.net/)
 * into a {@link Song} -- the format {@link songToLatex} writes. Only the
 * first `\beginsong ... \endsong` is read.
 *
 * - `\beginsong{Title}[by={Artist}]` sets the title and artist (the part
 *   of a title before `\\` is the title), and `\capo{2}` and `\meter{3}{4}`
 *   set the capo and meter.
 * - `\beginverse`/`\beginverse*` and `\beginchorus` start a verse or a
 *   chorus, and `\endverse`/`\endchorus` end it. The package has no
 *   section labels or bridges.
 * - `\[G]` chords sit over the lyrics after them (`\[B&]` is Bb), and `^`
 *   replays the chord at the same place in the first verse (or chorus).
 * - Lines outside a verse or chorus, `\textnote`/`\musicnote` lines, and
 *   `%` comments are skipped.
 */
export function parseSongsLatex(text: string): Song {
  const song: Song = { sections: [] };
  let current: SongSection | null = null;
  // The chords `^` replays: those of the first verse and the first chorus, in order.
  const firstChords: Partial<Record<SectionKind, string[]>> = {};
  let replayIndex = 0;
  const replay = (): string | undefined => {
    const chords = current !== null ? firstChords[current.kind] : undefined;
    return chords?.[replayIndex++];
  };

  const begin = text.search(/\\beginsong(?![A-Za-z])/);
  let body = begin === -1 ? text : text.slice(begin);
  const end = body.search(/\\endsong(?![A-Za-z])/);
  if (end !== -1) body = body.slice(0, end);

  if (begin !== -1) {
    const open = body.indexOf("{");
    const titleGroup = open !== -1 && /^\\beginsong\s*$/.test(body.slice(0, open)) ? bracedGroup(body, open) : null;
    if (titleGroup !== null) {
      const title = latexText(titleGroup.content.split("\\\\")[0]);
      if (title !== "") song.title = title;
      const options = /^\s*\[/.test(body.slice(titleGroup.end)) ? body.slice(titleGroup.end) : "";
      const by = /\bby\s*=\s*/.exec(options);
      if (by !== null) {
        const at = by.index + by[0].length;
        const artist = latexText(options[at] === "{" ? (bracedGroup(options, at)?.content ?? "") : /^[^,\]]*/.exec(options.slice(at))![0]);
        if (artist !== "") song.artist = artist;
      }
      // Drop the \beginsong{...}[...] header so its lines aren't read as lyrics.
      const optionsEnd = options !== "" ? options.indexOf("]") : -1;
      body = body.slice(titleGroup.end + (optionsEnd !== -1 ? optionsEnd + 1 : 0));
    } else {
      body = body.replace(/^\\beginsong/, "");
    }
  }

  for (const raw of body.split(/\r?\n/)) {
    let line = expandTabs(raw).trimEnd();

    const capo = /\\capo\s*\{\s*(\d+)\s*\}/.exec(line);
    if (capo !== null) {
      try {
        song.capo = parseCapo(capo[1]);
      } catch {
        // Leave it unset.
      }
    }
    const meter = /\\meter\s*\{\s*(\d+)\s*\}\s*\{\s*(\d+)\s*\}/.exec(line);
    if (meter !== null && Number(meter[1]) > 0 && Number(meter[2]) > 0) {
      song.meter = { beats: Number(meter[1]), unit: Number(meter[2]) };
    }

    const start = /^\s*\\begin(verse|chorus)(?![A-Za-z])\*?/.exec(line);
    if (start !== null) {
      current = { kind: start[1] as SectionKind, lines: [] };
      song.sections.push(current);
      replayIndex = 0;
      line = line.slice(start[0].length);
    }
    const stop = /\\end(?:verse|chorus)(?![A-Za-z])/.exec(line);
    if (stop !== null) line = line.slice(0, stop.index);

    if (current !== null && !/^\s*\\(?:textnote|musicnote|capo|meter|transpose)(?![A-Za-z])/.test(line)) {
      const parsed = latexLine(line, replay);
      if (parsed.lyrics !== "" || parsed.chords.length > 0) {
        current.lines.push(parsed);
        if (current === song.sections.find((s) => s.kind === current!.kind)) {
          (firstChords[current.kind] ??= []).push(...parsed.chords.map((c) => c.chord));
        }
      }
    }
    if (stop !== null) current = null;
  }

  song.sections = song.sections.filter((s) => s.lines.length > 0);
  return song;
}

/** A `{directive}` or `{directive: value}` on a line of its own. */
const DIRECTIVE_LINE = /^\s*\{\s*([A-Za-z_][\w-]*)\s*(?:[:\s]\s*(.*?))?\s*\}\s*$/;

/**
 * True if the text reads as ChordPro: it has a `{directive}` line, or a
 * line with an inline `[chord]` and something else on it -- lyrics or
 * another chord. A bracket alone on its line (`[Chorus]`, even `[A]`) is a
 * chords-over-lyrics section header, so that never counts by itself.
 */
export function looksLikeChordPro(text: string): boolean {
  for (const raw of text.split(/\r?\n/)) {
    if (DIRECTIVE_LINE.test(raw)) return true;
    if (/^\s*\[[^\]]*\]\s*$/.test(raw)) continue;
    for (const match of raw.matchAll(/\[([^\]]*)\]/g)) {
      if (isChordSymbol(match[1].trim())) return true;
    }
  }
  return false;
}

const SECTION_DIRECTIVES: Record<string, SectionKind> = {
  start_of_verse: "verse",
  sov: "verse",
  start_of_chorus: "chorus",
  soc: "chorus",
  start_of_bridge: "bridge",
  sob: "bridge",
};

/**
 * A section directive's label: `{start_of_verse: Verse 1}`, or ChordPro 6's
 * `{start_of_verse label="Verse 1"}`.
 */
function directiveLabel(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const attr = /^label\s*=\s*"([^"]*)"$|^label\s*=\s*'([^']*)'$/.exec(value);
  const label = (attr !== null ? (attr[1] ?? attr[2]) : value).trim();
  return label !== "" ? label : undefined;
}

/** A ChordPro line with its `[chords]` pulled out and placed at the columns they sat at in the lyrics. */
function chordProLine(line: string): SongLine {
  const chords: ChordPlacement[] = [];
  let lyrics = "";
  let pos = 0;
  for (const match of line.matchAll(/\[([^\]]*)\]/g)) {
    lyrics += line.slice(pos, match.index);
    pos = (match.index ?? 0) + match[0].length;
    const chord = match[1].trim();
    if (chord !== "") chords.push({ chord, column: lyrics.length });
  }
  lyrics = (lyrics + line.slice(pos)).trimEnd();
  return { lyrics: lyrics.trim() === "" ? "" : lyrics, chords };
}

/**
 * Parses ChordPro (https://www.chordpro.org/) into a {@link Song}.
 *
 * - `{title}`/`{t}`, `{artist}`, `{capo}`, and `{time}` set the metadata;
 *   `{subtitle}`/`{st}` is the artist if there's no `{artist}`. A capo or
 *   time that doesn't parse is ignored rather than failing the song.
 * - `{start_of_verse}`/`{sov}`, `{start_of_chorus}`/`{soc}`, and
 *   `{start_of_bridge}`/`{sob}` start a section, with an optional label;
 *   the matching `{end_of_...}` ends it. Other environments (`tab`,
 *   `grid`, ...) become verses, their lines kept as written.
 * - `{chorus}` (or `{chorus: Label}`) repeats the chorus.
 * - Outside a section block, a `{comment}`/`{c}` line starts a section the
 *   way a `[Label]` header does in chords-over-lyrics text, and a blank
 *   line ends one.
 * - `[G]` chords sit over the lyrics that follow them. Lines starting with
 *   `#` are comments; other directives are ignored.
 */
export function parseChordPro(text: string): Song {
  const song: Song = { sections: [] };
  let current: SongSection | null = null;
  /** Inside an explicit {start_of_...} block: blank lines and comments don't end it. */
  let inBlock = false;
  /** Inside a tab/grid/other block whose lines aren't lyrics with chords. */
  let verbatim = false;
  let subtitle: string | undefined;

  const startSection = (kind: SectionKind, label: string | undefined): SongSection => {
    const section: SongSection = { kind, lines: [], ...(label !== undefined ? { label } : {}) };
    song.sections.push(section);
    return section;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = expandTabs(raw).trimEnd();
    const directive = DIRECTIVE_LINE.exec(line);

    if (directive !== null) {
      const name = directive[1].toLowerCase();
      const value = directive[2]?.trim() || undefined;
      if (name.startsWith("end_of_") || /^eo[a-z]$/.test(name)) {
        current = null;
        inBlock = verbatim = false;
      } else if (name in SECTION_DIRECTIVES) {
        current = startSection(SECTION_DIRECTIVES[name], directiveLabel(value));
        inBlock = true;
        verbatim = false;
      } else if (name.startsWith("start_of_") || /^so[a-z]$/.test(name)) {
        const env = name.startsWith("start_of_") ? name.slice("start_of_".length) : name;
        const label = directiveLabel(value) ?? (env === "tab" || env === "sot" ? "Tab" : undefined);
        current = startSection("verse", label);
        inBlock = verbatim = true;
      } else if (name === "chorus") {
        startSection("chorus", directiveLabel(value));
        if (!inBlock) current = null;
      } else if ((name === "title" || name === "t") && value !== undefined) {
        song.title ??= value;
      } else if (name === "artist" && value !== undefined) {
        song.artist = value;
      } else if ((name === "subtitle" || name === "st") && value !== undefined) {
        subtitle ??= value;
      } else if (name === "capo" && value !== undefined) {
        try {
          song.capo = parseCapo(value);
        } catch {
          // Leave it unset.
        }
      } else if (name === "time" && value !== undefined) {
        try {
          song.meter = parseMeter(value);
        } catch {
          // Leave it unset.
        }
      } else if (["comment", "c", "comment_italic", "ci", "comment_box", "cb"].includes(name) && !inBlock) {
        current = value !== undefined ? startSection(sectionKind(value), value) : null;
      }
      continue;
    }

    if (/^\s*#/.test(line)) continue;

    if (line.trim() === "") {
      // A blank line right after a heading doesn't end that (still empty) section.
      if (!inBlock && current !== null && current.lines.length > 0) current = null;
      continue;
    }

    if (current === null) current = startSection("verse", undefined);
    current.lines.push(verbatim ? { lyrics: line, chords: [] } : chordProLine(line));
  }

  if (song.artist === undefined && subtitle !== undefined) song.artist = subtitle;
  // An empty chorus is a "repeat the chorus" marker; any other empty section is noise.
  song.sections = song.sections.filter((s) => s.lines.length > 0 || s.kind === "chorus");
  return song;
}

/**
 * Reads a `# Artist: ...`, `# Capo: 2`, or `# Time: 3/4` header's value
 * into `song`. False if `text` (the part after "#") isn't one of those.
 */
function readHeaderMeta(song: Song, text: string): boolean {
  const match = /^(artist|capo|time|meter)\s*:\s*(.*)$/i.exec(text.trim());
  if (match === null) return false;
  const [, key, value] = match;
  try {
    if (/^artist$/i.test(key)) {
      if (value !== "") song.artist = value;
    } else if (/^capo$/i.test(key)) {
      song.capo = parseCapo(value);
    } else {
      song.meter = parseMeter(value);
    }
  } catch {
    // Leave it unset.
  }
  return true;
}

/** Parses chords-over-lyrics text into a {@link Song}. */
function parseChordsOverLyrics(text: string): Song {
  const song: Song = { sections: [] };
  let current: SongSection | null = null;
  let pending: ChordPlacement[] | null = null;

  const addLine = (line: SongLine) => {
    if (current === null) {
      current = { kind: "verse", lines: [] };
      song.sections.push(current);
    }
    current.lines.push(line);
  };
  const flushPending = () => {
    if (pending !== null) {
      addLine({ lyrics: "", chords: pending });
      pending = null;
    }
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = expandTabs(raw).trimEnd();

    if (line.trim() === "") {
      flushPending();
      // A blank line right after a header doesn't end that (still empty) section.
      if (current !== null && (current as SongSection).lines.length > 0) current = null;
      continue;
    }

    const header = /^\s*\[([^\]]*)\]\s*$/.exec(line);
    if (header !== null) {
      flushPending();
      const label = header[1].trim();
      current = { kind: sectionKind(label), lines: [], ...(label !== "" ? { label } : {}) };
      song.sections.push(current);
      continue;
    }

    const title = /^\s*#\s*(.*)$/.exec(line);
    if (title !== null) {
      flushPending();
      if (!readHeaderMeta(song, title[1]) && song.title === undefined && title[1].trim() !== "") {
        song.title = title[1].trim();
      }
      continue;
    }

    const chords = chordLine(line);
    if (chords !== null) {
      flushPending();
      pending = chords;
      continue;
    }

    addLine({ lyrics: line, chords: pending ?? [] });
    pending = null;
  }
  flushPending();

  // An empty chorus is a "repeat the chorus" marker; any other empty section is noise.
  song.sections = song.sections.filter((s) => s.lines.length > 0 || s.kind === "chorus");
  return song;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

/** Parses "3/4" into a {@link Meter}. */
export function parseMeter(text: string): Meter {
  const match = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(text);
  if (match === null || Number(match[1]) === 0 || Number(match[2]) === 0) {
    throw new SongSheetError(`invalid meter ${JSON.stringify(text)} (expected e.g. "4/4" or "6/8")`);
  }
  return { beats: Number(match[1]), unit: Number(match[2]) };
}

export const MAX_CAPO = 24;

/** Parses a capo fret, 0-24. */
export function parseCapo(text: string): number {
  if (!/^\s*\d+\s*$/.test(text) || Number(text) > MAX_CAPO) {
    throw new SongSheetError(`invalid capo ${JSON.stringify(text)} (expected a fret from 0 to ${MAX_CAPO})`);
  }
  return Number(text);
}

/** `song` with every defined, non-empty field of `meta` taking precedence over its own. */
export function withMeta(song: Song, meta: SongMeta): Song {
  const out: Song = { ...song };
  if (meta.title !== undefined && meta.title.trim() !== "") out.title = meta.title.trim();
  if (meta.artist !== undefined && meta.artist.trim() !== "") out.artist = meta.artist.trim();
  if (meta.capo !== undefined) out.capo = meta.capo;
  if (meta.meter !== undefined) out.meter = meta.meter;
  return out;
}

// ---------------------------------------------------------------------------
// Chords: listing and transposing
// ---------------------------------------------------------------------------

/** Every distinct chord in the song, in order of first appearance. */
export function songChords(song: Song): string[] {
  const seen = new Set<string>();
  for (const section of song.sections) {
    for (const line of section.lines) {
      for (const { chord } of line.chords) seen.add(chord);
    }
  }
  return [...seen];
}

export interface TriadChords {
  /** Chords `fretcharts-triads` can voice, slash basses dropped, deduplicated, in order. */
  chords: string[];
  /** Chords it can't (e.g. "G9", "D7sus4", "N.C."), as written. */
  skipped: string[];
}

/**
 * Splits a song's chords into those the triad search accepts and those it
 * doesn't. A slash chord counts as its upper chord ("Am/G" -> "Am"), since
 * the search already tries every inversion.
 */
export function triadChords(chords: readonly string[]): TriadChords {
  const accepted = new Set<string>();
  const skipped: string[] = [];
  for (const chord of chords) {
    const upper = chord.replace(/\/[A-G][#b]?$/, "");
    try {
      parseChordSymbol(upper);
      accepted.add(upper);
    } catch {
      skipped.push(chord);
    }
  }
  return { chords: [...accepted], skipped };
}

const SYMBOL_PARTS = /^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/;

/** Moves a chord symbol's root (and slash bass) by `halfSteps`. "N.C." is unchanged. */
export function transposeChordSymbol(chord: string, halfSteps: number, accidental: Accidental): string {
  const match = SYMBOL_PARTS.exec(chord);
  if (match === null || /^N\.?C\.?$/.test(chord)) return chord;
  const [, root, suffix, bass] = match;
  const move = (note: string) => semitoneToNoteName(noteToSemitone(note) + halfSteps, accidental);
  return move(root) + suffix + (bass !== undefined ? "/" + move(bass) : "");
}

/** Major keys conventionally written with flats: F, Bb, Eb, Ab, Db. */
const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1]);

/**
 * Sharps or flats for a song transposed by `halfSteps`, guessing the key
 * from its first chord: flats if the new key is F, Bb, Eb, Ab, or Db major
 * (or their relative minors), sharps otherwise.
 */
export function preferredAccidental(song: Song, halfSteps: number): Accidental {
  const first = songChords(song).find((c) => SYMBOL_PARTS.test(c) && !/^N\.?C\.?$/.test(c));
  if (first === undefined) return "sharp";
  const [, root, suffix] = SYMBOL_PARTS.exec(first) as RegExpExecArray;
  const minor = /^(m|min|-)(?!aj)/.test(suffix);
  const pitchClass = (((noteToSemitone(root) + halfSteps) % 12) + 12) % 12;
  const majorKey = minor ? (pitchClass + 3) % 12 : pitchClass;
  return FLAT_MAJOR_KEYS.has(majorKey) ? "flat" : "sharp";
}

/**
 * The song with every chord moved by `halfSteps`. Columns are unchanged,
 * so a longer name ("A" -> "Bb") may sit a little closer to the next one.
 */
export function transposeSong(song: Song, halfSteps: number, accidental?: Accidental): Song {
  if (!Number.isInteger(halfSteps)) {
    throw new SongSheetError(`transpose must be a whole number of half steps, got ${halfSteps}`);
  }
  if (halfSteps % 12 === 0) return song;
  const acc = accidental ?? preferredAccidental(song, halfSteps);
  return {
    ...song,
    sections: song.sections.map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({
        ...line,
        chords: line.chords.map((c) => ({ ...c, chord: transposeChordSymbol(c.chord, halfSteps, acc) })),
      })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/**
 * Interleaves a line's chords into its lyrics: `renderChord` for each
 * chord, `escape` for each run of lyrics. Chords past the end of the lyrics
 * are separated by single spaces instead of padded out to their columns.
 */
function inlineChords(line: SongLine, renderChord: (chord: string) => string, escape: (text: string) => string): string {
  let out = "";
  let pos = 0;
  for (const { chord, column } of line.chords) {
    if (column > pos) {
      if (column < line.lyrics.length) {
        out += escape(line.lyrics.slice(pos, column));
        pos = column;
      } else {
        out += escape(line.lyrics.slice(pos));
        pos = line.lyrics.length;
        if (out !== "" && !out.endsWith(" ")) out += " ";
      }
    }
    out += renderChord(chord);
  }
  out += escape(line.lyrics.slice(pos));
  return out.trim();
}

/**
 * Each section ready to print: an empty chorus becomes a copy of the most
 * recent chorus before it, or is dropped if there isn't one.
 */
function expandRepeatedChoruses(song: Song): SongSection[] {
  const out: SongSection[] = [];
  let lastChorus: SongSection | undefined;
  for (const section of song.sections) {
    if (section.lines.length > 0) {
      out.push(section);
      if (section.kind === "chorus") lastChorus = section;
    } else if (lastChorus !== undefined) {
      out.push(lastChorus);
    }
  }
  return out;
}

const LATEX_SPECIALS: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

/** Escapes LaTeX's special characters in plain text. */
export function escapeLatex(text: string): string {
  return text.replace(/[\\&%$#_{}~^]/g, (ch) => LATEX_SPECIALS[ch]);
}

/**
 * LaTeX for the `songs` package: `\beginsong ... \endsong`, with
 * `\beginverse`/`\beginchorus` sections and `\[G]` chords. The package has
 * no bridge environment, so bridges are verses; section labels aren't
 * printed. Chord names are left as written -- the package typesets `#`
 * inside `\[...]` as a sharp.
 */
export function songToLatex(song: Song): string {
  const out: string[] = [];
  const title = escapeLatex(song.title ?? "");
  out.push(song.artist ? `\\beginsong{${title}}[by={${escapeLatex(song.artist)}}]` : `\\beginsong{${title}}`);
  if (song.meter) out.push(`\\meter{${song.meter.beats}}{${song.meter.unit}}`);
  if (song.capo) out.push(`\\capo{${song.capo}}`);

  for (const section of expandRepeatedChoruses(song)) {
    const env = section.kind === "chorus" ? "chorus" : "verse";
    out.push(`\\begin${env}`);
    for (const line of section.lines) {
      out.push(inlineChords(line, (c) => `\\[${c}]`, escapeLatex));
    }
    out.push(`\\end${env}`);
  }
  out.push("\\endsong");
  return out.join("\n") + "\n";
}

/**
 * ChordPro: metadata directives, then `{start_of_verse}` /
 * `{start_of_chorus}` / `{start_of_bridge}` blocks (with the header's
 * label, if any) and `[G]` chords. An empty chorus becomes `{chorus}`,
 * ChordPro's own "repeat the chorus" directive.
 */
export function songToChordPro(song: Song): string {
  const out: string[] = [];
  if (song.title) out.push(`{title: ${song.title}}`);
  if (song.artist) out.push(`{artist: ${song.artist}}`);
  if (song.capo) out.push(`{capo: ${song.capo}}`);
  if (song.meter) out.push(`{time: ${song.meter.beats}/${song.meter.unit}}`);

  for (const section of song.sections) {
    if (out.length > 0) out.push("");
    if (section.lines.length === 0) {
      const plain = section.label === undefined || /^(chorus|refrain)$/i.test(section.label);
      out.push(plain ? "{chorus}" : `{chorus: ${section.label}}`);
      continue;
    }
    out.push(section.label ? `{start_of_${section.kind}: ${section.label}}` : `{start_of_${section.kind}}`);
    for (const line of section.lines) {
      out.push(inlineChords(line, (c) => `[${c}]`, (t) => t));
    }
    out.push(`{end_of_${section.kind}}`);
  }
  return out.join("\n") + "\n";
}

/**
 * A line as a chord line over its lyrics, the way chord sites write it:
 * each chord at its column, pushed right just far enough to leave a space
 * after the one before when they'd collide (as a transposed "Bb" can).
 * Just the lyrics if the line has no chords, just the chords if it has no
 * lyrics.
 */
function chordsOverLyricsLines(line: SongLine): string[] {
  let chordLine = "";
  for (const { chord, column } of line.chords) {
    const at = chordLine === "" ? column : Math.max(column, chordLine.length + 1);
    chordLine = chordLine.padEnd(at) + chord;
  }
  if (chordLine === "") return [line.lyrics];
  return line.lyrics === "" ? [chordLine] : [chordLine, line.lyrics];
}

/**
 * Plain, fixed-width text with chords over the lyrics, as chord sites
 * write songs -- and as {@link parseSongText} reads them back. The title
 * is a `# Title` line, followed by `# Artist:`, `# Capo:`, and `# Time:`
 * lines. Every section gets a `[Label]` header: its own label, else its
 * kind ("Chorus", "Bridge", "Verse", with unlabeled verses numbered when
 * there's more than one). An empty chorus is its header alone, meaning
 * "chorus again".
 */
export function songToText(song: Song): string {
  const out: string[] = [];
  if (song.title) out.push(`# ${song.title}`);
  if (song.artist) out.push(`# Artist: ${song.artist}`);
  if (song.capo) out.push(`# Capo: ${song.capo}`);
  if (song.meter) out.push(`# Time: ${formatMeter(song.meter)}`);

  const unlabeledVerses = song.sections.filter((s) => s.kind === "verse" && s.label === undefined).length;
  let verseNumber = 0;
  for (const section of song.sections) {
    if (out.length > 0) out.push("");
    let label = section.label;
    if (label === undefined) {
      if (section.kind === "verse") label = unlabeledVerses > 1 ? `Verse ${++verseNumber}` : "Verse";
      else label = section.kind === "chorus" ? "Chorus" : "Bridge";
    }
    out.push(`[${label}]`);
    for (const line of section.lines) out.push(...chordsOverLyricsLines(line));
  }
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Sheet: the song laid out for display (the web UI's preview and print)
// ---------------------------------------------------------------------------

/**
 * A run of lyrics and the chord over its start. A display lines chords up
 * by stacking the chord over its text, so it works in any font -- unlike
 * the source text, whose columns only line up in a monospace one.
 */
export interface SheetSegment {
  chord?: string;
  text: string;
}

export interface SheetSection {
  kind: SectionKind;
  label?: string;
  /**
   * True for an empty chorus: a display shows just a "Chorus" marker,
   * the way a printed sheet does, instead of the chorus again.
   */
  repeat: boolean;
  lines: SheetSegment[][];
}

export interface SongSheet {
  title?: string;
  artist?: string;
  capo?: number;
  /** As written, e.g. "3/4". */
  meter?: string;
  sections: SheetSection[];
}

/**
 * Splits a line's lyrics at its chords' columns. Text before the first
 * chord is a chordless segment; chords past the end of the lyrics get
 * empty text, as does every chord on a chord-only line.
 */
export function lineSegments(line: SongLine): SheetSegment[] {
  const segments: SheetSegment[] = [];
  const firstColumn = line.chords.length > 0 ? line.chords[0].column : line.lyrics.length;
  if (firstColumn > 0 && line.lyrics.slice(0, firstColumn) !== "") {
    segments.push({ text: line.lyrics.slice(0, firstColumn) });
  }
  line.chords.forEach(({ chord, column }, i) => {
    const end = i + 1 < line.chords.length ? line.chords[i + 1].column : undefined;
    segments.push({ chord, text: line.lyrics.slice(column, end) });
  });
  return segments;
}

/** The song as a {@link SongSheet}. Empty choruses with nothing to repeat are dropped. */
export function songSheet(song: Song): SongSheet {
  const sections: SheetSection[] = [];
  let sawChorus = false;
  for (const section of song.sections) {
    const repeat = section.lines.length === 0;
    if (repeat && !sawChorus) continue;
    if (section.kind === "chorus" && !repeat) sawChorus = true;
    sections.push({
      kind: section.kind,
      ...(section.label !== undefined ? { label: section.label } : {}),
      repeat,
      lines: section.lines.map(lineSegments),
    });
  }
  return {
    ...(song.title ? { title: song.title } : {}),
    ...(song.artist ? { artist: song.artist } : {}),
    ...(song.capo ? { capo: song.capo } : {}),
    ...(song.meter ? { meter: formatMeter(song.meter) } : {}),
    sections,
  };
}

export interface ConvertSongOptions extends SongMeta {
  format?: SongFormat;
  transpose?: number;
  accidental?: Accidental;
}

/**
 * Parse, apply metadata overrides and transposition, and format, in one
 * step. "text" is chords over lyrics (see {@link songToText}); "chords"
 * lists the song's distinct chords on one line, separated by spaces.
 */
export function convertSong(text: string, options: ConvertSongOptions = {}): string {
  let song = withMeta(parseSongText(text), options);
  if (options.transpose) song = transposeSong(song, options.transpose, options.accidental);
  switch (options.format ?? "latex") {
    case "latex":
      return songToLatex(song);
    case "chordpro":
      return songToChordPro(song);
    case "text":
      return songToText(song);
    case "chords":
      return songChords(song).join(" ") + "\n";
    default:
      throw new SongSheetError(`unknown format ${JSON.stringify(options.format)} (expected ${SONG_FORMATS.join(", ")})`);
  }
}
