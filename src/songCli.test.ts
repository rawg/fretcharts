import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { parseSongArgs, runSong } from "./songCli";

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  const o = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));
  const e = vi.spyOn(process.stderr, "write").mockImplementation((c: unknown) => (err.push(String(c)), true));
  return {
    restore: () => (o.mockRestore(), e.mockRestore()),
    get stdout() {
      return out.join("");
    },
    get stderr() {
      return err.join("");
    },
  };
}

const SONG = "# From File\n[Verse]\nG     C\nHello world\n";

describe("parseSongArgs", () => {
  it("collects metadata and format options", () => {
    const opts = parseSongArgs(["song.txt", "--format", "chordpro", "--capo", "2", "--meter", "3/4", "--transpose", "-2"]);
    expect(opts.input).toBe("song.txt");
    expect(opts.convert).toMatchObject({ format: "chordpro", capo: 2, meter: { beats: 3, unit: 4 }, transpose: -2 });
  });

  it("rejects bad values", () => {
    expect(() => parseSongArgs(["--format", "pdf"])).toThrow(/--format/);
    expect(() => parseSongArgs(["--accidentals", "natural"])).toThrow(/--accidentals/);
  });
});

describe("runSong", () => {
  let cap: ReturnType<typeof capture>;
  let dir: string;
  beforeEach(() => {
    cap = capture();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "song-"));
    fs.writeFileSync(path.join(dir, "song.txt"), SONG);
  });
  afterEach(() => {
    cap.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes LaTeX for a file to stdout", async () => {
    expect(await runSong([path.join(dir, "song.txt"), "--artist", "Me"])).toBe(0);
    expect(cap.stdout).toMatch(/^\\beginsong\{From File\}\[by=\{Me\}\]\n/);
    expect(cap.stdout).toContain("\\[G]Hello \\[C]world");
  });

  it("reads stdin when there's no file or it's -", async () => {
    expect(await runSong(["--format", "chords"], () => SONG)).toBe(0);
    expect(await runSong(["-", "--format", "chords", "--transpose", "2"], () => SONG)).toBe(0);
    expect(cap.stdout).toBe("G C\nA D\n");
  });

  it("lets --title override the # line", async () => {
    expect(await runSong([path.join(dir, "song.txt"), "--format", "chordpro", "--title", "Flag"])).toBe(0);
    expect(cap.stdout).toMatch(/^\{title: Flag\}\n/);
  });

  it("writes to --output", async () => {
    const out = path.join(dir, "song.tex");
    expect(await runSong([path.join(dir, "song.txt"), "--output", out])).toBe(0);
    expect(fs.readFileSync(out, "utf8")).toMatch(/\\endsong\n$/);
    expect(cap.stdout).toBe("");
  });

  it("reports bad input on stderr", async () => {
    expect(await runSong(["--capo", "x"], () => SONG)).not.toBe(0);
    expect(await runSong(["--format", "pdf"], () => SONG)).toBe(1);
    expect(cap.stderr).toMatch(/--format must be one of/);
    expect(await runSong([path.join(dir, "missing.txt")])).toBe(1);
    expect(cap.stderr).toMatch(/ENOENT/);
  });
});

describe("runSong with FretCharts files", () => {
  let cap: ReturnType<typeof capture>;
  let dir: string;
  beforeEach(() => {
    cap = capture();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "song-file-"));
  });
  afterEach(() => {
    cap.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes a type: song file, trimming line ends, and reads it back with flags overriding", async () => {
    const yamlPath = path.join(dir, "song.yaml");
    expect(await runSong(["--output", yamlPath, "--capo", "1", "--meter", "6/8", "--format", "chordpro"], () => "  G   C   \nla la la\n")).toBe(0);
    const written = fs.readFileSync(yamlPath, "utf8");
    expect(written).toMatch(/^type: song\nversion: /);
    expect(written).toContain("text: |2\n    G   C\n  la la la\n");
    expect(written).toContain("meter: 6/8");

    expect(await runSong([yamlPath])).toBe(0);
    expect(cap.stdout).toMatch(/^\{capo: 1\}\n\{time: 6\/8\}\n/);
    expect(await runSong([yamlPath, "--format", "latex", "--capo", "4"])).toBe(0);
    expect(cap.stdout).toContain("\\capo{4}");
  });

  it("infers the format from --output's extension", async () => {
    const cho = path.join(dir, "out.cho");
    expect(await runSong(["--output", cho], () => SONG)).toBe(0);
    expect(fs.readFileSync(cho, "utf8")).toMatch(/^\{title: From File\}/);
  });

  it("refuses a FretCharts file of another type", async () => {
    const chord = path.join(dir, "chord.yaml");
    fs.writeFileSync(chord, "type: chord\nnotation: x02220\n");
    expect(await runSong([chord])).toBe(1);
    expect(cap.stderr).toMatch(/type: chord FretCharts file, not a song/);
  });
});
