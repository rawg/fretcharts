import { describe, it, expect } from "vitest";
import { parseChordSymbol } from "./chordSymbol";
import { pitchAt, parseTuning } from "./tuning";
import { formatVoicing } from "./triads";
import {
  ChordFinderError,
  ChordFinderOptions,
  chordFinderDocument,
  findChordVoicings,
  fingerChord,
  voicingsToCsv,
} from "./chordFinder";

const find = (symbol: string, options: ChordFinderOptions = {}) => findChordVoicings(parseChordSymbol(symbol), options);
const shapes = (symbol: string, options: ChordFinderOptions = {}) => find(symbol, options).voicings.map((v) => formatVoicing(v.frets));

describe("fingerChord", () => {
  it("needs no barre for four fretted notes", () => {
    expect(fingerChord([null, 3, 2, 0, 1, 0])).toEqual({});
    expect(fingerChord([3, 2, 0, 0, 3, 3])).toEqual({});
  });

  it("finds the barre in a barre chord", () => {
    expect(fingerChord([1, 3, 3, 2, 1, 1])).toEqual({ barre: { fret: 1, strings: [6, 1] } });
    expect(fingerChord([null, 3, 5, 5, 5, 3])).toEqual({ barre: { fret: 3, strings: [5, 1] } });
  });

  it("uses the thumb for a fifth fretted note on the low string", () => {
    // Five fretted notes and no two share a fret under one finger: thumb on 6, four fingers for the rest.
    expect(fingerChord([2, 4, 3, 5, 4, null])).toEqual({ thumb: 6 });
  });

  it("keeps the thumb at or below the fingers", () => {
    expect(fingerChord([5, 4, 6, 7, 8, null])).toBeNull();
  });

  it("allows only one barre", () => {
    // Needs barres at both 3 and 5; the thumb can't help from fret 4, above the index.
    expect(fingerChord([4, 3, 3, 5, 5, 7])).toBeNull();
  });

  it("can't barre over an open string", () => {
    expect(fingerChord([1, 1, 0, 1, 1, 1])).toEqual({ barre: { fret: 1, strings: [6, 5] } });
  });
});

describe("findChordVoicings", () => {
  it("finds the open chords", () => {
    expect(shapes("C")).toContain("x32010");
    expect(shapes("G")).toContain("320003");
    expect(shapes("E7")).toContain("020100");
  });

  it("sounds every chord tone and nothing else", () => {
    const chord = parseChordSymbol("Bm7b5");
    const tones = new Set(["B", "D", "F", "A"]);
    for (const v of findChordVoicings(chord, { frets: [0, 7] }).voicings) {
      const notes = v.frets.flatMap((f, i) => (f === null ? [] : [pitchAt("EADGBE"[i], f, "flat")]));
      expect(new Set(notes.map((n) => n.replace("Cb", "B")))).toEqual(tones);
    }
  });

  it("labels intervals and roots", () => {
    const c = find("C", { frets: [0, 3] }).voicings.find((v) => formatVoicing(v.frets) === "x32010")!;
    expect(c.intervals).toEqual({ 5: "R", 4: "3", 3: "5", 2: "R", 1: "3" });
    expect(c.rootStrings).toEqual([5, 2]);
    expect(c.position).toBe(1);
  });

  it("stays within the strings and frets", () => {
    for (const v of find("C", { strings: [1, 4], frets: [3, 8] }).voicings) {
      expect(v.frets.slice(0, 2)).toEqual([null, null]);
      for (const f of v.frets) if (f !== null) expect(f).toBeGreaterThanOrEqual(3);
    }
  });

  it("respects the max span", () => {
    for (const v of find("Dm7", { maxSpan: 3 }).voicings) {
      const fretted = v.frets.filter((f): f is number => f !== null && f > 0);
      expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(2);
    }
  });

  it("rules out muted strings inside the chord with adjacent", () => {
    expect(shapes("C")).toContain("x3x010");
    const adjacent = shapes("C", { adjacent: true });
    expect(adjacent).not.toContain("x3x010");
    expect(adjacent).toContain("x32010");
    for (const shape of adjacent) expect(shape.replace(/-/g, "")).not.toMatch(/[\d]x+[\d]/);
  });

  it("puts the root in the bass on request", () => {
    expect(shapes("C", { rootInBass: true })).not.toContain("032010");
    for (const v of find("C", { rootInBass: true }).voicings) {
      const lowest = v.frets.findIndex((f) => f !== null);
      expect(v.rootStrings[0]).toBe(6 - lowest);
    }
  });

  it("finds chop chords with min fretted notes, using one barre", () => {
    expect(shapes("F", { frets: [1, 3], minFretted: 6 })).toEqual(["133211"]);
    const chops = find("A7", { minFretted: 6, adjacent: true }).voicings;
    expect(chops.length).toBeGreaterThan(0);
    for (const v of chops) {
      expect(v.frets.every((f) => f !== null && f > 0)).toBe(true);
      expect(v.fingering.barre).toBeDefined();
    }
  });

  it("finds wide mandolin chop chords", () => {
    const result = find("G", { tuning: parseTuning("GDAE"), maxSpan: 6, minFretted: 4 });
    expect(result.voicings.map((v) => formatVoicing(v.frets))).toContain("7523");
    for (const v of result.voicings) {
      const fretted = v.frets as number[];
      expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(5);
    }
  });

  it("works in other tunings", () => {
    expect(shapes("D", { tuning: parseTuning("DADF#AD"), frets: [0, 0] })).toContain("000000");
  });

  it("orders voicings up the neck", () => {
    const positions = find("Am").voicings.map((v) => v.position);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("explains impossible searches", () => {
    expect(() => find("A7", { strings: [1, 3] })).toThrow(ChordFinderError);
    expect(() => find("A7", { strings: [1, 3] })).toThrow(/4 notes, but only 3 strings/);
    expect(() => find("C", { minFretted: 7 })).toThrow(/can't fit on 6 strings/);
    expect(() => find("C", { frets: [0, 25] })).toThrow(/within 0-24/);
    expect(() => find("C", { strings: [1, 7] })).toThrow(/within 1-6/);
    expect(() => find("G", { tuning: parseTuning("GDAE"), maxSpan: 9 })).toThrow(/max span must be 1-8 frets/);
    expect(() => find("C7", { frets: [1, 1], strings: [1, 4] })).toThrow(/no playable C7 voicing/);
  });
});

describe("chordFinderDocument", () => {
  it("writes a type: chords file named for the chord", () => {
    const result = find("F", { frets: [1, 3], minFretted: 6 });
    expect(chordFinderDocument(result)).toEqual({
      type: "chords",
      collectionLabel: "F",
      columns: 6,
      csv: 'notes,root,string-labels\n133211,"6,4,1",R 5 R 3 5 R\n',
    });
    expect(chordFinderDocument(result, { label: "", columns: 3 })).not.toHaveProperty("collectionLabel");
  });

  it("adds a tuning column for a non-standard tuning", () => {
    const tuning = "DADGBE";
    const result = find("D", { tuning: parseTuning(tuning), frets: [0, 3], minFretted: 0, adjacent: true, rootInBass: true });
    expect(voicingsToCsv(result, tuning).split("\n")[0]).toBe("notes,root,string-labels,tuning");
  });
});
