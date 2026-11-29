import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { parse as parseYaml } from "yaml";
import { parseScaleArgs, runScale } from "./scaleCli";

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

describe("parseScaleArgs", () => {
  it("joins the scale's words and reads the ranges", () => {
    const opts = parseScaleArgs(["A", "minor", "pentatonic", "--strings", "1-3", "--frets", "7-5", "--note-labels", "notes"]);
    expect(opts.scale).toBe("A minor pentatonic");
    expect(opts.search).toMatchObject({ strings: [1, 3], frets: [5, 7], labels: "notes" });
    expect(opts.label).toBeUndefined();
  });

  it("takes a title, or none", () => {
    expect(parseScaleArgs(["A", "major", "--label", "Mine"]).label).toBe("Mine");
    expect(parseScaleArgs(["A", "major", "--no-label"]).label).toBe("");
  });

  it("rejects bad values", () => {
    expect(() => parseScaleArgs(["A", "major", "--frets", "five"])).toThrow(/--frets must be a number or a range/);
    expect(() => parseScaleArgs(["A", "major", "--note-labels", "degrees"])).toThrow(/--note-labels must be one of/);
  });
});

describe("runScale", () => {
  let cap: ReturnType<typeof capture>;
  let dir: string;
  beforeEach(() => {
    cap = capture();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "scale-"));
  });
  afterEach(() => {
    cap.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes an SVG to stdout", async () => {
    expect(await runScale(["A", "minor", "pentatonic", "--frets", "5-8"])).toBe(0);
    expect(cap.stdout).toMatch(/^<svg[\s\S]*A minor pentatonic[\s\S]*<\/svg>\n$/);
  });

  it("writes a type: scale or type: neck FretCharts file for a .yaml --output", async () => {
    const box = path.join(dir, "box.yaml");
    expect(await runScale(["A", "C", "D", "E", "G", "--frets", "5-8", "--strings", "1", "--output", box])).toBe(0);
    expect(parseYaml(fs.readFileSync(box, "utf8"))).toMatchObject({ type: "scale", label: "A C D E G", notes: "1:5:R:root\n1:8:b3" });

    const neck = path.join(dir, "neck.yaml");
    expect(await runScale(["D", "major", "--tuning", "DADGBE", "--output", neck])).toBe(0);
    expect(parseYaml(fs.readFileSync(neck, "utf8"))).toMatchObject({ type: "neck", tuning: "DADGBE", firstFret: 0, lastFret: 12 });
    expect(cap.stdout).toBe("");
  });

  it("reports bad input on stderr", async () => {
    expect(await runScale(["A", "flamenco"])).toBe(1);
    expect(cap.stderr).toMatch(/unknown scale "flamenco"/);
    expect(await runScale(["A", "major", "--strings", "0-3"])).toBe(1);
    expect(cap.stderr).toMatch(/strings must be within 1-6/);
    expect(await runScale(["A", "major", "--note-labels", "x"])).toBe(1);
    expect(cap.stderr).toMatch(/--note-labels must be one of/);
    expect(await runScale(["A", "major", "--tuning", "xyz"])).toBe(1);
    expect(cap.stderr).toMatch(/invalid note letter/);
  });
});
