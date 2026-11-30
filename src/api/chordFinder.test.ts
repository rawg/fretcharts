import { describe, it, expect } from "vitest";
import { handleRequest } from "./index";
import { MAX_VOICINGS } from "./chordFinder";

const find = (body: unknown) => handleRequest("/chord-finder", body);

describe("/chord-finder", () => {
  it("draws the voicings as a grid and returns the CSV", () => {
    const result = find({ chord: "F", frets: "1-3", minFretted: 6 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.svg).toMatch(/^<svg[\s\S]*>F</);
    expect(result.data.csv).toBe('notes,root,string-labels\n133211,"6,4,1",R 5 R 3 5 R\n');
    expect(result.data.grid?.charts).toHaveLength(1);
    expect(result.data.grid?.columns).toBe(6);
    expect(result.data.warnings).toEqual([]);
  });

  it("passes every option through", () => {
    const result = find({
      chord: "D",
      strings: "1-6",
      frets: "0-3",
      maxSpan: 3,
      adjacent: true,
      rootInBass: true,
      minFretted: 0,
      tuning: "DADGBE",
      label: "Drop D",
      columns: 2,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.csv).toMatch(/^notes,root,string-labels,tuning\n/);
    expect(result.data.grid?.collectionLabel).toBe("Drop D");
    expect(result.data.grid?.columns).toBe(2);
  });

  it(`stops at ${MAX_VOICINGS} voicings with a warning`, () => {
    const result = find({ chord: "C" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.grid?.charts).toHaveLength(MAX_VOICINGS);
    expect(result.data.warnings?.[0]).toMatch(new RegExp(`^Found \\d+ voicings; showing the first ${MAX_VOICINGS}`));
  });

  it("rejects bad requests", () => {
    expect(find(null)).toEqual({ ok: false, error: "request body must be a JSON object" });
    expect(find({})).toMatchObject({ ok: false, error: expect.stringMatching(/chord is required/) });
    expect(find({ chord: "C", frets: 5 })).toMatchObject({ ok: false, error: "frets must be a string" });
    expect(find({ chord: "C", adjacent: "yes" })).toMatchObject({ ok: false, error: "adjacent must be true or false" });
    expect(find({ chord: "C", maxSpan: 0 })).toMatchObject({ ok: false, error: "maxSpan must be a positive integer" });
    expect(find({ chord: "C", minFretted: -1 })).toMatchObject({ ok: false });
    expect(find({ chord: "C", columns: 1.5 })).toMatchObject({ ok: false, error: "columns must be a positive integer" });
    expect(find({ chord: "Cmaj13" })).toMatchObject({ ok: false, error: expect.stringMatching(/unsupported chord quality/) });
    expect(find({ chord: "G", tuning: "GDAE", maxSpan: 9 })).toMatchObject({ ok: false, error: expect.stringMatching(/max span must be 1-8/) });
    expect(find({ chord: "C7", strings: "1-3" })).toMatchObject({ ok: false, error: expect.stringMatching(/4 notes/) });
  });
});

describe("/chord-finder on a mandolin", () => {
  it("renders G chop chords spanning up to 8 frets", () => {
    const result = find({ chord: "G", tuning: "GDAE", minFretted: 4, maxSpan: 8 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.csv).toContain("\n7523,");
    expect(result.data.grid?.charts.length).toBeGreaterThan(0);
  });
});
