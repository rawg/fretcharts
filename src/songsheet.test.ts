import { describe, it, expect } from "vitest";
import {
  SongSheetError,
  convertSong,
  escapeLatex,
  isChordSymbol,
  lineSegments,
  looksLikeChordPro,
  looksLikeSongsLatex,
  parseChordPro,
  parseSongsLatex,
  parseCapo,
  parseMeter,
  parseSongText,
  preferredAccidental,
  songChords,
  songSheet,
  songToChordPro,
  songToLatex,
  songToText,
  transposeChordSymbol,
  transposeSong,
  triadChords,
  withMeta,
} from "./songsheet";

describe("isChordSymbol", () => {
  it.each([
    "G", "Am", "F#", "Bb", "C#m7", "Ebmaj7", "Bm7b5", "Bø7", "Cdim7", "C°7", "Gaug", "G+",
    "Asus2", "Dsus4", "Dsus", "D7sus4", "Cadd9", "C5", "C6/9", "G9", "A11", "C13", "C7b9",
    "C7#9", "AmMaj7", "Am(maj7)", "C7(b9)", "Am/G", "F#m7/C#", "D/F#", "N.C.", "NC",
  ])("accepts %s", (symbol) => {
    expect(isChordSymbol(symbol)).toBe(true);
  });

  it.each(["I", "a", "Bob", "Go", "Add", "Hm", "Gs", "Am/", "C/H", "the", "Gmm", "C7b"])("rejects %s", (word) => {
    expect(isChordSymbol(word)).toBe(false);
  });
});

describe("parseSongText", () => {
  it("lines chords up with the lyrics under them", () => {
    const song = parseSongText("G       C\nHello there friend");
    expect(song.sections).toEqual([
      { kind: "verse", lines: [{ lyrics: "Hello there friend", chords: [{ chord: "G", column: 0 }, { chord: "C", column: 8 }] }] },
    ]);
  });

  it("gives a repeated chord its own column", () => {
    const [line] = parseSongText("G   C   G\nabcdefghijkl").sections[0].lines;
    expect(line.chords.map((c) => c.column)).toEqual([0, 4, 8]);
  });

  it("keeps chord-only lines: intros, back-to-back chord lines, and a last line", () => {
    const song = parseSongText("G C\nD   G\nwords here\nA E");
    expect(song.sections[0].lines).toEqual([
      { lyrics: "", chords: [{ chord: "G", column: 0 }, { chord: "C", column: 2 }] },
      { lyrics: "words here", chords: [{ chord: "D", column: 0 }, { chord: "G", column: 4 }] },
      { lyrics: "", chords: [{ chord: "A", column: 0 }, { chord: "E", column: 2 }] },
    ]);
  });

  it("keeps a chord line followed by a blank line as chord-only", () => {
    const song = parseSongText("G C\n\nwords");
    expect(song.sections.map((s) => s.lines.map((l) => l.lyrics))).toEqual([[""], ["words"]]);
  });

  it("reads headers as sections, by kind", () => {
    const song = parseSongText("[Verse 1]\na\n[Chorus]\nb\n[Refrain]\nc\n[Bridge]\nd\n[Intro]\ne");
    expect(song.sections.map((s) => [s.kind, s.label])).toEqual([
      ["verse", "Verse 1"],
      ["chorus", "Chorus"],
      ["chorus", "Refrain"],
      ["bridge", "Bridge"],
      ["verse", "Intro"],
    ]);
  });

  it("puts content before any header in an unlabeled verse", () => {
    const song = parseSongText("first\n[Chorus]\nsecond");
    expect(song.sections[0]).toEqual({ kind: "verse", lines: [{ lyrics: "first", chords: [] }] });
  });

  it("splits sections at blank lines, but not right after a header", () => {
    const song = parseSongText("[Chorus]\n\na\nb\n\nc");
    expect(song.sections.map((s) => [s.kind, s.lines.length])).toEqual([
      ["chorus", 2],
      ["verse", 1],
    ]);
  });

  it("keeps an empty chorus as a repeat marker and drops other empty sections", () => {
    const song = parseSongText("[Chorus]\na\n[Verse 2]\n[Chorus]");
    expect(song.sections.map((s) => [s.kind, s.lines.length])).toEqual([
      ["chorus", 1],
      ["chorus", 0],
    ]);
  });

  it("takes the first # line as the title", () => {
    expect(parseSongText("# One\n# Two\nla").title).toBe("One");
  });

  it("expands tabs before lining chords up", () => {
    const [line] = parseSongText("\tG\nabcdefghij").sections[0].lines;
    expect(line.chords).toEqual([{ chord: "G", column: 8 }]);
  });

  it("treats a line with any non-chord word as lyrics", () => {
    const [line] = parseSongText("G C and").sections[0].lines;
    expect(line).toEqual({ lyrics: "G C and", chords: [] });
  });

  it("handles CRLF line endings", () => {
    expect(parseSongText("G\r\nla\r\n").sections[0].lines).toEqual([{ lyrics: "la", chords: [{ chord: "G", column: 0 }] }]);
  });
});

describe("looksLikeChordPro", () => {
  it.each([
    "{title: Song}\nwords",
    "[G]Hello [C]there",
    "[G] [C] [D]",
    "words\n  {start_of_chorus}  \nmore",
  ])("detects %j", (text) => {
    expect(looksLikeChordPro(text)).toBe(true);
  });

  it.each([
    "# Song\n[Verse 1]\nG    C\nHello there",
    "[A]\nwords",
    "[Chorus]",
    "I said [laughs] hello",
    "",
  ])("leaves %j as chords over lyrics", (text) => {
    expect(looksLikeChordPro(text)).toBe(false);
  });
});

describe("parseChordPro", () => {
  it("places inline chords at their columns in the lyrics", () => {
    const song = parseChordPro("[G]Will the [G7]circle be un[C]broken");
    expect(song.sections).toEqual([
      {
        kind: "verse",
        lines: [
          {
            lyrics: "Will the circle be unbroken",
            chords: [{ chord: "G", column: 0 }, { chord: "G7", column: 9 }, { chord: "C", column: 21 }],
          },
        ],
      },
    ]);
  });

  it("keeps a line of only chords as a chord-only line", () => {
    const [line] = parseChordPro("[G] [C] [D]").sections[0].lines;
    expect(line.lyrics).toBe("");
    expect(line.chords.map((c) => c.chord)).toEqual(["G", "C", "D"]);
  });

  it("reads metadata directives, case-insensitively and in short forms", () => {
    const song = parseChordPro("{t: Circle}\n{ARTIST: Carter}\n{capo: 2}\n{time: 3/4}\n{key: G}\nwords");
    expect(song).toMatchObject({ title: "Circle", artist: "Carter", capo: 2, meter: { beats: 3, unit: 4 } });
  });

  it("uses the subtitle as the artist only when there's no artist", () => {
    expect(parseChordPro("{st: Trad.}\nwords").artist).toBe("Trad.");
    expect(parseChordPro("{st: Trad.}\n{artist: Carter}\nwords").artist).toBe("Carter");
  });

  it("ignores a capo or time it can't read", () => {
    const song = parseChordPro("{capo: high}\n{time: 4/4 3/4}\nwords");
    expect(song.capo).toBeUndefined();
    expect(song.meter).toBeUndefined();
  });

  it("reads section blocks, their labels, and blank lines inside them", () => {
    const song = parseChordPro(
      [
        "{start_of_verse: Verse 1}",
        "[G]one",
        "",
        "two",
        "{end_of_verse}",
        '{soc label="Refrain"}',
        "three",
        "{eoc}",
        "{start_of_bridge}",
        "four",
        "{end_of_bridge}",
        "{chorus}",
      ].join("\n"),
    );
    expect(song.sections.map((s) => [s.kind, s.label, s.lines.map((l) => l.lyrics)])).toEqual([
      ["verse", "Verse 1", ["one", "two"]],
      ["chorus", "Refrain", ["three"]],
      ["bridge", undefined, ["four"]],
      ["chorus", undefined, []],
    ]);
  });

  it("starts a section at a comment outside a block, and ends one at a blank line", () => {
    const song = parseChordPro("{c: Verse 2}\none\n\ntwo\n{comment: Chorus}\n{title: T}");
    expect(song.sections.map((s) => [s.kind, s.label, s.lines.map((l) => l.lyrics)])).toEqual([
      ["verse", "Verse 2", ["one"]],
      ["verse", undefined, ["two"]],
      ["chorus", "Chorus", []],
    ]);
  });

  it("keeps a tab block's lines as written", () => {
    const song = parseChordPro("{start_of_tab}\ne|--[0]--|\n{end_of_tab}");
    expect(song.sections).toEqual([{ kind: "verbatim", environment: "tab", lines: [{ lyrics: "e|--[0]--|", chords: [] }] }]);
  });

  it("skips # comment lines and unknown directives", () => {
    const song = parseChordPro("# a comment\n{new_page}\n[G]words");
    expect(song.sections[0].lines).toEqual([{ lyrics: "words", chords: [{ chord: "G", column: 0 }] }]);
  });

  it("round-trips through songToChordPro", () => {
    const text = [
      "{title: Circle}",
      "{artist: Carter}",
      "{capo: 2}",
      "{time: 3/4}",
      "",
      "{start_of_verse: Verse 1}",
      "There are [G]loved ones in the [G7]glory",
      "[C] [G]",
      "{end_of_verse}",
      "",
      "{start_of_chorus}",
      "[G]Will the circle be un[C]broken",
      "{end_of_chorus}",
      "",
      "{chorus}",
      "",
    ].join("\n");
    expect(songToChordPro(parseSongText(text))).toBe(text);
  });

  it("transposes like chords-over-lyrics input", () => {
    expect(convertSong("[G]Hello [C]there", { format: "chordpro", transpose: 2 })).toBe("{start_of_verse}\n[A]Hello [D]there\n{end_of_verse}\n");
  });
});

describe("LaTeX notes, diagrams, transposing, and LilyPond", () => {
  it("turns a note of just the key, capo, and time into song details", () => {
    const song = parseSongsLatex("\\beginsong{T}\n\\musicnote{Key of G, \\( \\frac{3}{4} \\) time}\n\\musicnote{capo 2, key of F\\#}\n\\beginverse\nx\n\\endverse\n\\endsong");
    expect(song).toMatchObject({ key: "G", capo: 2, meter: { beats: 3, unit: 4 } });
    expect(song.sections.map((s) => s.kind)).toEqual(["verse"]);
  });

  it("keeps other notes, between sections and inside them, including one over several lines", () => {
    const song = parseSongsLatex(
      "\\beginsong{T}\n\\musicnote{\nWritten in\n2014.\n}\n\\textnote{Slowly}\n\\beginverse\n\\musicnote{muted}\nx\n\\endverse\n\\musicnote{Pick up in C}\n\\endsong",
    );
    expect(song.sections).toEqual([
      { kind: "note", lines: [{ lyrics: "Written in 2014.", chords: [], note: true }, { lyrics: "Slowly", chords: [], note: true }] },
      { kind: "verse", lines: [{ lyrics: "muted", chords: [], note: true }, { lyrics: "x", chords: [] }] },
      { kind: "note", lines: [{ lyrics: "Pick up in C", chords: [], note: true }] },
    ]);
  });

  it("makes \"repeat chorus\" a repeated chorus", () => {
    const song = parseSongsLatex("\\beginchorus\nc\n\\endchorus\n\\beginverse\nv\n\\endverse\n\\musicnote{Repeat chorus}");
    expect(songToChordPro(song)).toBe("{start_of_chorus}\nc\n{end_of_chorus}\n\n{start_of_verse}\nv\n{end_of_verse}\n\n{chorus}\n");
  });

  it("reads \\gtab diagrams, with and without a base fret and fingering", () => {
    const song = parseSongsLatex("\\beginsong{T}\n\\gtab{C/G}{332010:342010}\n\\gtab{B&}{3:X13331}\n\\gtab{bad}{nope}\n\\endsong");
    expect(song.definitions).toEqual([
      { name: "C/G", baseFret: 1, frets: [3, 3, 2, 0, 1, 0], fingers: [3, 4, 2, 0, 1, 0] },
      { name: "Bb", baseFret: 3, frets: [null, 1, 3, 3, 3, 1] },
    ]);
    expect(songToChordPro(song)).toBe(
      "{title: T}\n{define: C/G base-fret 1 frets 3 3 2 0 1 0 fingers 3 4 2 0 1 0}\n{define: Bb base-fret 3 frets x 1 3 3 3 1}\n",
    );
  });

  it("applies \\transpose to the chords after it, spelled for the new key", () => {
    const song = parseSongsLatex(
      "\\beginsong{T}\n\\beginverse\n\\[G]one ^two\n\\endverse\n\\transpose{-2}\n\\beginverse\n^uno \\[A]dos\n\\endverse\n\\endsong",
    );
    expect(song.sections.map((s) => s.lines[0].chords.map((c) => c.chord))).toEqual([["G"], ["F", "G"]]);
    expect(parseSongsLatex("\\transpose{1}\n\\beginverse\n\\[A]x\n\\endverse").sections[0].lines[0].chords[0].chord).toBe("Bb");
  });

  it("keeps a LilyPond block as a verbatim ly section", () => {
    const song = parseSongsLatex("\\beginsong{T}\n  \\begin{lilypond}\n    \\score {\n      c4 d\n    }\n  \\end{lilypond}\n\\beginverse\nx\n\\endverse\n\\endsong");
    expect(song.sections[0]).toEqual({
      kind: "verbatim",
      environment: "ly",
      lines: [{ lyrics: "\\score {", chords: [] }, { lyrics: "  c4 d", chords: [] }, { lyrics: "}", chords: [] }],
    });
    expect(songToChordPro(song)).toContain("{start_of_ly}\n\\score {\n  c4 d\n}\n{end_of_ly}");
    expect(songToLatex(song)).toContain("\\begin{lilypond}\n\\score {\n  c4 d\n}\n\\end{lilypond}");
  });

  it("round-trips notes, the key, and diagrams through LaTeX and ChordPro", () => {
    const chordpro = [
      "{title: T}",
      "{key: G}",
      "{define: G base-fret 1 frets 3 2 0 0 0 3 fingers 2 1 0 0 0 3}",
      "",
      "{comment: Pick up in C}",
      "{comment: Slowly}",
      "",
      "{start_of_verse}",
      "{comment: muted}",
      "[G]x",
      "{end_of_verse}",
      "",
      "{start_of_tab: Riff}",
      "e|--0--|",
      "{end_of_tab}",
      "",
    ].join("\n");
    expect(songToChordPro(parseSongText(chordpro))).toBe(chordpro);
    expect(songToChordPro(parseSongText(songToLatex(parseSongText(chordpro))))).toBe(chordpro.replace("{start_of_tab: Riff}", "{start_of_verse}").replace("{end_of_tab}", "{end_of_verse}"));
  });
});

describe("ChordPro notes and diagrams", () => {
  it("reads a comment between sections as a note, unless it names a section", () => {
    const song = parseChordPro("{c: Key of G, capo 2}\n{c: Verse 1}\nx\n\n{c: Chorus}");
    expect(song.sections.map((s) => [s.kind, s.label, s.lines.map((l) => l.lyrics)])).toEqual([
      ["note", undefined, ["Key of G, capo 2"]],
      ["verse", "Verse 1", ["x"]],
      ["chorus", "Chorus", []],
    ]);
  });

  it("reads {define} and {key}", () => {
    const song = parseChordPro("{key: Am}\n{define: Am base-fret 1 frets x 0 2 2 1 0}\n{define: junk}");
    expect(song.key).toBe("Am");
    expect(song.definitions).toEqual([{ name: "Am", baseFret: 1, frets: [null, 0, 2, 2, 1, 0] }]);
  });

  it("transposes the key and drops the diagrams", () => {
    const song = transposeSong(parseChordPro("{key: G}\n{define: G base-fret 1 frets 3 2 0 0 0 3}\n[G]x"), 2);
    expect(song.key).toBe("A");
    expect(song.definitions).toBeUndefined();
  });

  it("writes notes and the key in text output", () => {
    expect(songToText(parseChordPro("{key: G}\n{c: Pick up in C}\n{sov}\n{c: muted}\n[G]x\n{eov}"))).toBe(
      "# Key: G\n\n(Pick up in C)\n\n[Verse]\n(muted)\nG\nx\n",
    );
  });
});

describe("looksLikeSongsLatex", () => {
  it.each(["\\beginsong{T}\n\\endsong", "\\beginverse\nwords\n\\endverse", "\\beginchorus", "\\[G]words"])("detects %j", (text) => {
    expect(looksLikeSongsLatex(text)).toBe(true);
  });

  it.each(["[G]words", "# T\nG\nwords", "a \\ backslash", "\\beginsongs"])("leaves %j alone", (text) => {
    expect(looksLikeSongsLatex(text)).toBe(false);
  });

  it("wins over ChordPro detection in parseSongText", () => {
    expect(parseSongText("\\beginverse\n\\[G]Hello\n\\endverse").sections[0].lines[0]).toEqual({
      lyrics: "Hello",
      chords: [{ chord: "G", column: 0 }],
    });
  });
});

describe("parseSongsLatex", () => {
  it("reads the title, artist, capo, and meter", () => {
    const song = parseSongsLatex("\\beginsong{Rock \\& Roll \\\\ Alt}[by={Ada \\& Charles}, sr={Ps 1}]\n\\meter{3}{4}\n\\capo{2}\n\\beginverse\nwords\n\\endverse\n\\endsong");
    expect(song).toMatchObject({ title: "Rock & Roll", artist: "Ada & Charles", capo: 2, meter: { beats: 3, unit: 4 } });
  });

  it("reads | as a measure bar annotation, which isn't a chord", () => {
    const song = parseSongsLatex("\\beginverse\nI |\\[C]come to a|lone \\textbar{} x\n\\endverse");
    expect(song.sections[0].lines[0]).toEqual({
      lyrics: "I come to alone | x",
      chords: [{ chord: "*|", column: 2 }, { chord: "C", column: 2 }, { chord: "*|", column: 11 }],
    });
    expect(songChords(song)).toEqual(["C"]);
    expect(songToChordPro(transposeSong(song, 2))).toBe("{start_of_verse}\nI [*|][D]come to a[*|]lone | x\n{end_of_verse}\n");
    expect(songToLatex(song)).toContain("I |\\[C]come to a|lone \\textbar{} x");
    expect(lineSegments(song.sections[0].lines[0])[1]).toEqual({ chord: "|", text: "" });
  });

  it("replays chords, not measure bars, at each ^", () => {
    const song = parseSongsLatex("\\beginverse\n|\\[G]one |\\[C]two\n\\endverse\n\\beginverse\n|^uno |^dos\n\\endverse");
    expect(song.sections[1].lines[0].chords.map((c) => c.chord)).toEqual(["*|", "G", "*|", "C"]);
  });

  it("reads a capo and meter with unbraced one-digit arguments, and skips commented-out ones", () => {
    expect(parseSongsLatex("\\capo 2\n\\meter 6 8\n\\beginverse\nx\n\\endverse")).toMatchObject({ capo: 2, meter: { beats: 6, unit: 8 } });
    expect(parseSongsLatex("% \\capo{3}\n\\beginverse\nx\n\\endverse").capo).toBeUndefined();
  });

  it("reads an unbraced by= option", () => {
    expect(parseSongsLatex("\\beginsong{T}[by=Trad., sr=x]\n\\endsong").artist).toBe("Trad.");
  });

  it("places chords, undoing escapes and collapsing spaces", () => {
    const song = parseSongsLatex("\\beginverse\n  \\[G]Fifty   \\[B&]cents, 100\\%   \\[F#m]off % a comment\n\\endverse");
    expect(song.sections[0].lines[0]).toEqual({
      lyrics: "Fifty cents, 100% off",
      chords: [{ chord: "G", column: 0 }, { chord: "Bb", column: 6 }, { chord: "F#m", column: 18 }],
    });
  });

  it("keeps chord-only lines and drops other commands but not their text", () => {
    const song = parseSongsLatex("\\beginverse*\n\\[G] \\[C]\n\\emph{loud} words\\brk\\rep{2}\n\\textnote{Slowly}\n\\endverse");
    expect(song.sections[0].lines).toEqual([
      { lyrics: "", chords: [{ chord: "G", column: 0 }, { chord: "C", column: 1 }] },
      { lyrics: "loud words (x2)", chords: [] },
      { lyrics: "Slowly", chords: [], note: true },
    ]);
  });

  it("makes verses and choruses, and skips text outside them", () => {
    const song = parseSongsLatex("\\beginsong{T}\nstray\n\\beginverse\none\n\\endverse\n\\beginchorus\ntwo\n\\endchorus\n\\endsong\n\\beginsong{Second}\n\\endsong");
    expect(song.title).toBe("T");
    expect(song.sections.map((s) => [s.kind, s.lines.map((l) => l.lyrics)])).toEqual([
      ["verse", ["one"]],
      ["chorus", ["two"]],
    ]);
  });

  it("replays the first verse's chords at each ^", () => {
    const song = parseSongsLatex("\\beginverse\n\\[G]one \\[C]two\n\\[D]three\n\\endverse\n\\beginverse\n^uno ^dos\n^tres\n\\endverse");
    expect(song.sections[1].lines.map((l) => l.chords)).toEqual([
      [{ chord: "G", column: 0 }, { chord: "C", column: 4 }],
      [{ chord: "D", column: 0 }],
    ]);
  });

  it("round-trips through songToLatex", () => {
    const text = [
      "\\beginsong{Will the Circle}[by={Ada R. Habershon}]",
      "\\meter{3}{4}",
      "\\capo{2}",
      "\\beginverse",
      "There are \\[G]loved ones in the \\[G7]glory,",
      "\\[C] \\[G]",
      "\\endverse",
      "\\beginchorus",
      "\\[G]Will the circle be un\\[C]broken",
      "\\endchorus",
      "\\endsong",
      "",
    ].join("\n");
    expect(songToLatex(parseSongText(text))).toBe(text);
  });

  it("converts to ChordPro", () => {
    expect(convertSong("\\beginsong{T}\n\\beginchorus\n\\[G]Hey\n\\endchorus\n\\endsong", { format: "chordpro", transpose: 2 })).toBe(
      "{title: T}\n\n{start_of_chorus}\n[A]Hey\n{end_of_chorus}\n",
    );
  });
});

describe("metadata", () => {
  it("parses meters and capos", () => {
    expect(parseMeter("6/8")).toEqual({ beats: 6, unit: 8 });
    expect(parseMeter(" 3 / 4 ")).toEqual({ beats: 3, unit: 4 });
    expect(() => parseMeter("4")).toThrow(SongSheetError);
    expect(() => parseMeter("0/4")).toThrow(SongSheetError);
    expect(parseCapo("3")).toBe(3);
    expect(() => parseCapo("25")).toThrow(SongSheetError);
    expect(() => parseCapo("-1")).toThrow(SongSheetError);
  });

  it("lets non-empty overrides win over the text's own title", () => {
    const song = parseSongText("# From text\nla");
    expect(withMeta(song, { title: "Flag" }).title).toBe("Flag");
    expect(withMeta(song, { title: "  " }).title).toBe("From text");
  });
});

describe("chords and transposing", () => {
  it("lists distinct chords in order of first appearance", () => {
    expect(songChords(parseSongText("G C G\n[Chorus]\nD G"))).toEqual(["G", "C", "D"]);
  });

  it("moves the root and slash bass, keeping the quality", () => {
    expect(transposeChordSymbol("Am7/G", 2, "sharp")).toBe("Bm7/A");
    expect(transposeChordSymbol("C6/9", 1, "flat")).toBe("Db6/9");
    expect(transposeChordSymbol("F#m7b5", -1, "sharp")).toBe("Fm7b5");
    expect(transposeChordSymbol("N.C.", 3, "sharp")).toBe("N.C.");
  });

  it("guesses sharps or flats from the new key", () => {
    const g = parseSongText("G C D");
    expect(preferredAccidental(g, 3)).toBe("flat"); // Bb
    expect(preferredAccidental(g, 2)).toBe("sharp"); // A
    expect(preferredAccidental(parseSongText("Em C"), 5)).toBe("sharp"); // Am -> C major
    expect(preferredAccidental(parseSongText("Em C"), 3)).toBe("flat"); // Gm -> Bb major
    expect(preferredAccidental(parseSongText("Emaj7"), 1)).toBe("flat"); // Fmaj7, not a minor chord
  });

  it("transposes every chord in the song", () => {
    const song = transposeSong(parseSongText("G   D/F#\nla la la"), 2);
    expect(song.sections[0].lines[0].chords.map((c) => c.chord)).toEqual(["A", "E/G#"]);
    expect(transposeSong(song, 12)).toBe(song);
    expect(() => transposeSong(song, 1.5)).toThrow(SongSheetError);
  });
});

describe("songToLatex", () => {
  it("writes a songs-package song", () => {
    const song = withMeta(parseSongText("# Title\n[Verse]\nG     C\nHello world\n[Chorus]\nD\nYes"), {
      artist: "Someone",
      capo: 2,
      meter: { beats: 3, unit: 4 },
    });
    expect(songToLatex(song)).toBe(
      [
        "\\beginsong{Title}[by={Someone}]",
        "\\meter{3}{4}",
        "\\capo{2}",
        "\\beginverse",
        "\\[G]Hello \\[C]world",
        "\\endverse",
        "\\beginchorus",
        "\\[D]Yes",
        "\\endchorus",
        "\\endsong",
        "",
      ].join("\n"),
    );
  });

  it("wraps a song with no headers in a verse", () => {
    expect(songToLatex(parseSongText("la la"))).toBe("\\beginsong{}\n\\beginverse\nla la\n\\endverse\n\\endsong\n");
  });

  it("escapes lyrics, title, and artist, but not chord names", () => {
    expect(escapeLatex("50% & $5 #1 a_b {x} ~ ^ \\")).toBe(
      "50\\% \\& \\$5 \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}",
    );
    const out = songToLatex(withMeta(parseSongText("F#\nR&B"), { title: "A & B", artist: "C_D" }));
    expect(out).toContain("\\beginsong{A \\& B}[by={C\\_D}]");
    expect(out).toContain("\\[F#]R\\&B");
  });

  it("spaces out chords past the end of the lyrics", () => {
    expect(songToLatex(parseSongText("        G       C\nhome"))).toContain("home \\[G] \\[C]");
    expect(songToLatex(parseSongText("G   C        D\nhome"))).toContain("\\[G]home \\[C] \\[D]");
  });

  it("repeats the previous chorus for an empty one, and treats bridges as verses", () => {
    const out = songToLatex(parseSongText("[Chorus]\nsing\n[Bridge]\nhum\n[Chorus]"));
    expect(out).toBe(
      "\\beginsong{}\n\\beginchorus\nsing\n\\endchorus\n\\beginverse\nhum\n\\endverse\n\\beginchorus\nsing\n\\endchorus\n\\endsong\n",
    );
    expect(songToLatex(parseSongText("[Chorus]\n[Verse]\nla"))).not.toContain("chorus");
  });
});

describe("songToChordPro", () => {
  it("writes directives, labeled sections, and inline chords", () => {
    const song = withMeta(parseSongText("# T\n[Verse 1]\nG     C\nHello world\n[Bridge]\nD\nhm\n[Chorus]\nla\n[Chorus]\n[Refrain 2]"), {
      artist: "A",
      capo: 3,
      meter: { beats: 6, unit: 8 },
    });
    expect(songToChordPro(song)).toBe(
      [
        "{title: T}",
        "{artist: A}",
        "{capo: 3}",
        "{time: 6/8}",
        "",
        "{start_of_verse: Verse 1}",
        "[G]Hello [C]world",
        "{end_of_verse}",
        "",
        "{start_of_bridge: Bridge}",
        "[D]hm",
        "{end_of_bridge}",
        "",
        "{start_of_chorus: Chorus}",
        "la",
        "{end_of_chorus}",
        "",
        "{chorus}",
        "",
        "{chorus: Refrain 2}",
        "",
      ].join("\n"),
    );
  });

  it("starts unlabeled sections without a label and with no leading blank line", () => {
    expect(songToChordPro(parseSongText("la"))).toBe("{start_of_verse}\nla\n{end_of_verse}\n");
  });

  it("leaves capo 0 out", () => {
    expect(songToChordPro(withMeta(parseSongText("la"), { capo: 0 }))).not.toContain("capo");
  });
});

describe("songToText", () => {
  it("writes chords over lyrics with metadata headers and bracketed sections", () => {
    const song = withMeta(parseChordPro("{start_of_verse: Verse 1}\nThere are [G]loved ones in the [G7]glory\n{end_of_verse}\n{soc}\n[G]Will the [C]circle\n[D] [G]\n{eoc}\n{chorus}"), {
      title: "Circle",
      artist: "Carter",
      capo: 2,
      meter: { beats: 3, unit: 4 },
    });
    expect(songToText(song)).toBe(
      [
        "# Circle",
        "# Artist: Carter",
        "# Capo: 2",
        "# Time: 3/4",
        "",
        "[Verse 1]",
        "          G                 G7",
        "There are loved ones in the glory",
        "",
        "[Chorus]",
        "G        C",
        "Will the circle",
        "D G",
        "",
        "[Chorus]",
        "",
      ].join("\n"),
    );
  });

  it("names unlabeled sections by kind, numbering verses when there are several", () => {
    const song = parseSongsLatex("\\beginverse\none\n\\endverse\n\\beginchorus\ntwo\n\\endchorus\n\\beginverse\nthree\n\\endverse");
    expect(songToText(song)).toBe("[Verse 1]\none\n\n[Chorus]\ntwo\n\n[Verse 2]\nthree\n");
    expect(songToText(parseSongText("[Bridge]\nx\n\nalone"))).toBe("[Bridge]\nx\n\n[Verse]\nalone\n");
  });

  it("keeps a space between chords that would run together", () => {
    const song = transposeSong(parseSongText("A B\nab cd"), 1, "flat");
    expect(songToText(song)).toBe("[Verse]\nBb C\nab cd\n");
  });

  it("reads back as the same song", () => {
    const text = [
      "# Will the Circle Be Unbroken?",
      "# Artist: Ada R. Habershon",
      "# Capo: 2",
      "# Time: 3/4",
      "",
      "[Verse 1]",
      "G                           G7",
      "There are loved ones in the glory,",
      "",
      "[Chorus]",
      "G                  G7",
      "Will the circle be unbroken",
      "C G",
      "",
      "[Chorus]",
      "",
    ].join("\n");
    expect(songToText(parseSongText(text))).toBe(text);
    expect(parseSongText(text)).toMatchObject({ title: "Will the Circle Be Unbroken?", artist: "Ada R. Habershon", capo: 2, meter: { beats: 3, unit: 4 } });
  });

  it("ignores a header capo or time it can't read, and keeps other # lines as the title", () => {
    const song = parseSongText("# Capo: high\n# Time: soon\n# Real Title\nwords");
    expect(song).toMatchObject({ title: "Real Title" });
    expect(song.capo).toBeUndefined();
    expect(song.meter).toBeUndefined();
  });
});

describe("convertSong", () => {
  const text = "# Song\nG     D\nla la la";

  it("defaults to LaTeX", () => {
    expect(convertSong(text)).toBe(songToLatex(parseSongText(text)));
  });

  it("formats ChordPro and chord lists, after transposing", () => {
    expect(convertSong(text, { format: "chordpro", transpose: 2 })).toContain("[A]la la [E]la");
    expect(convertSong(text, { format: "chords", transpose: 3 })).toBe("Bb F\n");
    expect(convertSong(text, { format: "chords", transpose: 3, accidental: "sharp" })).toBe("A# F\n");
  });

  it("rejects an unknown format", () => {
    expect(() => convertSong(text, { format: "pdf" as never })).toThrow(SongSheetError);
  });
});

describe("triadChords", () => {
  it("keeps what a triad can play, reducing slash chords to their upper chord", () => {
    expect(triadChords(["G", "Am/G", "Am", "D9", "Bm7b5", "N.C.", "C/E"])).toEqual({
      chords: ["G", "Am", "Bm7b5", "C"],
      skipped: ["D9", "N.C."],
    });
  });
});

describe("lineSegments", () => {
  it("splits lyrics at chord columns, keeping text before the first chord", () => {
    const [line] = parseSongText("    G     C\nHey there you all").sections[0].lines;
    expect(lineSegments(line)).toEqual([
      { text: "Hey " },
      { chord: "G", text: "there " },
      { chord: "C", text: "you all" },
    ]);
  });

  it("gives chords past the end, and on chord-only lines, empty text", () => {
    const [short, only] = parseSongText("G      C\nla\nD A").sections[0].lines;
    expect(lineSegments(short)).toEqual([{ chord: "G", text: "la" }, { chord: "C", text: "" }]);
    expect(lineSegments(only)).toEqual([{ chord: "D", text: "" }, { chord: "A", text: "" }]);
    expect(lineSegments({ lyrics: "just words", chords: [] })).toEqual([{ text: "just words" }]);
  });
});

describe("songSheet", () => {
  it("carries metadata and marks repeated choruses, dropping one with nothing to repeat", () => {
    const song = withMeta(parseSongText("# T\n[Chorus]\n[Verse]\nG\nla\n[Chorus]\nC\nhey\n[Chorus]"), {
      artist: "A",
      capo: 2,
      meter: { beats: 3, unit: 4 },
    });
    expect(songSheet(song)).toEqual({
      title: "T",
      artist: "A",
      capo: 2,
      meter: "3/4",
      sections: [
        { kind: "verse", label: "Verse", repeat: false, lines: [[{ chord: "G", text: "la" }]] },
        { kind: "chorus", label: "Chorus", repeat: false, lines: [[{ chord: "C", text: "hey" }]] },
        { kind: "chorus", label: "Chorus", repeat: true, lines: [] },
      ],
    });
  });

  it("leaves out capo 0 and missing metadata", () => {
    expect(songSheet(withMeta(parseSongText("la"), { capo: 0 }))).toEqual({
      sections: [{ kind: "verse", repeat: false, lines: [[{ text: "la" }]] }],
    });
  });
});
