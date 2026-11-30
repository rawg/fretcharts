import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { parseDocument, buildDocument, runDocument, songDocumentText, DocumentError, SongDocument } from "./document";
import { SongSheetError, songFormatForPath } from "./songsheet";

const SONG_YAML = [
  "type: song",
  "title: Circle",
  "artist: Someone",
  "capo: 2",
  "meter: 3/4",
  "text: |2",
  "    G     C",
  "  la la la la",
  "",
].join("\n");

describe("type: song documents", () => {
  it("parses, keeping the text's leading spaces", () => {
    expect(parseDocument(SONG_YAML)).toEqual({
      type: "song",
      title: "Circle",
      artist: "Someone",
      capo: 2,
      meter: "3/4",
      text: "  G     C\nla la la la\n",
    });
  });

  it("requires text and checks values like fretcharts-song does", () => {
    expect(() => parseDocument("type: song\ntitle: x\n")).toThrow(/requires a "text" field/);
    expect(() => parseDocument("type: song\ntext: G\ncapo: 30\n")).toThrow(SongSheetError);
    expect(() => parseDocument("type: song\ntext: G\nmeter: four\n")).toThrow(/invalid meter/);
    expect(() => parseDocument("type: song\ntext: G\ntranspose: 1.5\n")).toThrow(/whole number/);
    expect(() => parseDocument("type: song\ntext: G\naccidentals: natural\n")).toThrow(/"sharp" or "flat"/);
    expect(() => parseDocument("type: song\ntext: G\nformat: pdf\n")).toThrow(/"format" must be one of/);
    expect(() => parseDocument("type: song\ntext: G\nstylesheet: x\n")).toThrow(/unrecognized field "stylesheet"/);
  });

  it("lists song among the types in errors", () => {
    expect(() => parseDocument("type: lyrics\n")).toThrow(/"chords", "song"/);
  });

  it("converts to text, not an image", () => {
    const doc = parseDocument(SONG_YAML) as SongDocument;
    expect(() => buildDocument(doc, ".")).toThrow(DocumentError);
    expect(songDocumentText(doc)).toBe(
      "\\beginsong{Circle}[by={Someone}]\n\\meter{3}{4}\n\\capo{2}\n\\beginverse\nla\\[G] la la\\[C] la\n\\endverse\n\\endsong\n",
    );
    expect(songDocumentText({ ...doc, format: "chordpro", transpose: 2 })).toContain("la[A] la la[D] la");
    expect(songDocumentText({ ...doc, format: "chordpro" }, "latex")).toMatch(/^\\beginsong/);
  });

  it("maps output extensions to formats", () => {
    expect(songFormatForPath("a/song.TEX")).toBe("latex");
    expect(songFormatForPath("song.cho")).toBe("chordpro");
    expect(songFormatForPath("song.chordpro")).toBe("chordpro");
    expect(songFormatForPath("song.txt")).toBe("text");
    expect(songFormatForPath("song.md")).toBeUndefined();
    expect(songFormatForPath(undefined)).toBeUndefined();
  });
});

describe("runDocument with a type: song file", () => {
  let dir: string;
  let stdout: string;
  let stderr: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "song-doc-"));
    stdout = "";
    stderr = "";
    vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => ((stdout += String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c: unknown) => ((stderr += String(c)), true));
    fs.writeFileSync(path.join(dir, "song.yaml"), SONG_YAML);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const docPath = () => path.join(dir, "song.yaml");

  it("writes LaTeX to stdout", async () => {
    expect(await runDocument({ documentPath: docPath() })).toBe(0);
    expect(stdout).toMatch(/^\\beginsong\{Circle\}/);
  });

  it("picks ChordPro from a .cho output path and applies a transpose override", async () => {
    const out = path.join(dir, "song.cho");
    expect(await runDocument({ documentPath: docPath(), output: out, transpose: -2 })).toBe(0);
    expect(fs.readFileSync(out, "utf8")).toContain("la[F] la la[Bb] la");
  });

  it("refuses an image output path", async () => {
    expect(await runDocument({ documentPath: docPath(), output: path.join(dir, "song.png") })).toBe(1);
    expect(stderr).toMatch(/not an image/);
  });

  it("reformats to YAML, leaving transpose unbaked", async () => {
    const out = path.join(dir, "copy.yaml");
    expect(await runDocument({ documentPath: docPath(), output: out, transpose: 3, bakeTranspose: true })).toBe(0);
    const copy = parseDocument(fs.readFileSync(out, "utf8")) as SongDocument;
    expect(copy).toMatchObject({ type: "song", transpose: 3, text: "  G     C\nla la la la\n" });
  });
});
