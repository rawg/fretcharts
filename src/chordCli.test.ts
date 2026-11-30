import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { parse as parseYaml } from "yaml";
import { parseChordArgs, runChord } from "./chordCli";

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

describe("parseChordArgs", () => {
  it("reads the chord and search options", () => {
    const opts = parseChordArgs([
      "A7", "--strings", "1-4", "--frets", "9-5", "--max-span", "3", "--adjacent", "--min-fretted", "4", "--root-bass",
    ]);
    expect(opts.chord).toBe("A7");
    expect(opts.search).toMatchObject({
      strings: [1, 4],
      frets: [5, 9],
      maxSpan: 3,
      adjacent: true,
      minFretted: 4,
      rootInBass: true,
    });
    expect(opts.label).toBeUndefined();
  });

  it("takes a title, or none, and columns", () => {
    expect(parseChordArgs(["C", "--label", "Mine"]).label).toBe("Mine");
    expect(parseChordArgs(["C", "--no-label"]).label).toBe("");
    expect(parseChordArgs(["C", "--columns", "3"]).columns).toBe(3);
  });

  it("rejects bad values", () => {
    expect(() => parseChordArgs(["C", "--frets", "five"])).toThrow(/--frets must be a number or a range/);
    expect(() => parseChordArgs(["C", "--max-span", "0"])).toThrow(/--max-span must be an integer of at least 1/);
    expect(() => parseChordArgs(["C", "--min-fretted", "-1"])).toThrow();
  });
});

describe("runChord", () => {
  let cap: ReturnType<typeof capture>;
  let dir: string;
  beforeEach(() => {
    cap = capture();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chord-"));
  });
  afterEach(() => {
    cap.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes an SVG grid to stdout", async () => {
    expect(await runChord(["F", "--frets", "1-3", "--min-fretted", "6"])).toBe(0);
    expect(cap.stdout).toMatch(/^<svg[\s\S]*>F<[\s\S]*<\/svg>\n$/);
  });

  it("writes a CSV for a .csv --output", async () => {
    const csv = path.join(dir, "f.csv");
    expect(await runChord(["F", "--frets", "1-3", "--min-fretted", "6", "--output", csv])).toBe(0);
    expect(fs.readFileSync(csv, "utf8")).toBe('notes,root,string-labels\n133211,"6,4,1",R 5 R 3 5 R\n');
  });

  it("writes a type: chords FretCharts file for a .yaml --output", async () => {
    const file = path.join(dir, "d.yaml");
    expect(
      await runChord(["D", "--tuning", "DADGBE", "--frets", "0-3", "--adjacent", "--root-bass", "--columns", "3", "--output", file]),
    ).toBe(0);
    const doc = parseYaml(fs.readFileSync(file, "utf8"));
    expect(doc).toMatchObject({ type: "chords", collectionLabel: "D", columns: 3 });
    expect(doc.csv).toMatch(/^notes,root,string-labels,tuning\n/);
    expect(cap.stdout).toBe("");
  });

  it("reports bad input on stderr", async () => {
    expect(await runChord(["Cmaj13"])).toBe(1);
    expect(cap.stderr).toMatch(/unsupported chord quality/);
    expect(await runChord(["C", "--strings", "0-3"])).toBe(1);
    expect(cap.stderr).toMatch(/strings must be within 1-6/);
    expect(await runChord(["C7", "--strings", "1-3"])).toBe(1);
    expect(cap.stderr).toMatch(/C7 has 4 notes, but only 3 strings are searched/);
    expect(await runChord(["C", "--tuning", "xyz"])).toBe(1);
    expect(cap.stderr).toMatch(/invalid note letter/);
  });
});
