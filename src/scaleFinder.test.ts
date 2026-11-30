import { describe, it, expect } from "vitest";
import {
  SCALE_NAMES,
  ScaleFinderError,
  findScaleNotes,
  fitsScaleChart,
  parseRange,
  parseScale,
  scaleDocument,
  scaleTitle,
} from "./scaleFinder";
import { buildDocument } from "./document";
import { parseTuning } from "./tuning";

const names = (text: string) => parseScale(text).notes.map((n) => n.name);
const intervals = (text: string) => parseScale(text).notes.map((n) => n.interval);

describe("parseScale: named scales", () => {
  it.each([
    ["C major", "C D E F G A B"],
    ["A minor", "A B C D E F G"],
    ["D dorian", "D E F G A B C"],
    ["E phrygian", "E F G A B C D"],
    ["F lydian", "F G A B C D E"],
    ["G mixolydian", "G A B C D E F"],
    ["B locrian", "B C D E F G A"],
    ["A minor pentatonic", "A C D E G"],
    ["C major pentatonic", "C D E G A"],
    ["A blues", "A C D Eb E G"],
    ["C major blues", "C D Eb E G A"],
  ])("%s is %s", (scale, expected) => {
    expect(names(scale).join(" ")).toBe(expected);
  });

  it("spells one letter per degree, with double accidentals if need be", () => {
    expect(names("B major")).toEqual(["B", "C#", "D#", "E", "F#", "G#", "A#"]);
    expect(names("Gb major")).toEqual(["Gb", "Ab", "Bb", "Cb", "Db", "Eb", "F"]);
    expect(names("F# lydian")).toContain("B#");
    expect(names("Ab locrian")).toContain("Bbb");
  });

  it("labels the intervals the scale's own way", () => {
    expect(intervals("C lydian")).toEqual(["R", "2", "3", "#4", "5", "6", "7"]);
    expect(intervals("A blues")).toEqual(["R", "b3", "4", "b5", "5", "b7"]);
  });

  it("accepts aliases and any case, and names the scale canonically", () => {
    expect(parseScale("a Natural  Minor")).toMatchObject({ name: "minor", root: "A" });
    expect(parseScale("bb Ionian")).toMatchObject({ name: "major", root: "Bb" });
    expect(parseScale("E minor blues").name).toBe("blues");
    expect(parseScale("D aeolian").name).toBe("minor");
    expect(SCALE_NAMES).toContain("natural minor");
  });

  it("rejects an unknown name or a missing tonic", () => {
    expect(() => parseScale("A harmonic minor")).toThrow(/unknown scale "harmonic minor"; expected one of: major/);
    expect(() => parseScale("minor pentatonic")).toThrow(/"minor" isn't a note name/);
    expect(() => parseScale("  ")).toThrow(ScaleFinderError);
  });
});

describe("parseScale: note lists", () => {
  it("takes the first note as the root and orders the rest upward from it", () => {
    const scale = parseScale("A, G, e, D C");
    expect(scale.name).toBeUndefined();
    expect(scale.root).toBe("A");
    expect(scale.notes.map((n) => [n.name, n.interval])).toEqual([
      ["A", "R"],
      ["C", "b3"],
      ["D", "4"],
      ["E", "5"],
      ["G", "b7"],
    ]);
  });

  it("keeps the list's spelling", () => {
    expect(names("Eb Gb Bb")).toEqual(["Eb", "Gb", "Bb"]);
    expect(names("D# F# A#")).toEqual(["D#", "F#", "A#"]);
  });

  it("rejects repeated notes, by name or pitch", () => {
    expect(() => parseScale("A C A")).toThrow("A is listed twice");
    expect(() => parseScale("A C# Db")).toThrow("C# and Db are the same note");
  });
});

describe("parseRange and fitsScaleChart", () => {
  it("reads a range, a single number, or a backward range", () => {
    expect(parseRange("5-8", "frets")).toEqual([5, 8]);
    expect(parseRange(" 3 ", "frets")).toEqual([3, 3]);
    expect(parseRange("8 - 5", "frets")).toEqual([5, 8]);
    expect(() => parseRange("5-", "frets")).toThrow(/frets must be a number or a range/);
  });

  it("fits the open strings plus frets 1-5, or any five frets", () => {
    expect(fitsScaleChart([0, 5])).toBe(true);
    expect(fitsScaleChart([3, 5])).toBe(true);
    expect(fitsScaleChart([5, 9])).toBe(true);
    expect(fitsScaleChart([0, 6])).toBe(false);
    expect(fitsScaleChart([5, 10])).toBe(false);
  });
});

describe("findScaleNotes", () => {
  it("finds every note in the box, low string first, marking the roots", () => {
    const result = findScaleNotes(parseScale("A minor pentatonic"), { frets: [5, 8] });
    expect(result.chart).toBe("scale");
    expect(result.strings).toEqual([1, 6]);
    expect(result.markers.slice(0, 4)).toEqual([
      { string: 6, fret: 5, label: "R", className: "root" },
      { string: 6, fret: 8, label: "b3" },
      { string: 5, fret: 5, label: "4" },
      { string: 5, fret: 7, label: "5" },
    ]);
    expect(result.markers).toHaveLength(12);
  });

  it("limits strings, labels with note names or nothing, and includes open strings", () => {
    const notes = findScaleNotes(parseScale("E minor pentatonic"), { strings: [1, 2], frets: [0, 3], labels: "notes" });
    expect(notes.markers).toEqual([
      { string: 2, fret: 0, label: "B" },
      { string: 2, fret: 3, label: "D" },
      { string: 1, fret: 0, label: "E", className: "root" },
      { string: 1, fret: 3, label: "G" },
    ]);
    const bare = findScaleNotes(parseScale("E minor pentatonic"), { strings: [1, 1], frets: [0, 3], labels: "none" });
    expect(bare.markers).toEqual([{ string: 1, fret: 0, className: "root" }, { string: 1, fret: 3 }]);
  });

  it("uses the tuning", () => {
    const result = findScaleNotes(parseScale("D major"), { tuning: parseTuning("DADGBE"), strings: [6, 6], frets: [0, 2] });
    expect(result.markers).toEqual([
      { string: 6, fret: 0, label: "R", className: "root" },
      { string: 6, fret: 2, label: "2" },
    ]);
  });

  it("chooses a neck diagram for frets wider than a scale chart, defaulting to 0-12", () => {
    const result = findScaleNotes(parseScale("A minor pentatonic"));
    expect(result.chart).toBe("neck");
    expect(result.frets).toEqual([0, 12]);
  });

  it("rejects strings or frets out of range, and a box with no notes", () => {
    const scale = parseScale("A minor");
    expect(() => findScaleNotes(scale, { strings: [1, 7] })).toThrow("strings must be within 1-6 for a 6-string tuning");
    expect(() => findScaleNotes(scale, { tuning: parseTuning("EADG"), strings: [1, 5] })).toThrow(/1-4 for a 4-string/);
    expect(() => findScaleNotes(scale, { tuning: parseTuning("BEADGBE"), strings: [1, 8] })).toThrow(/1-7 for a 7-string/);
    expect(() => findScaleNotes(scale, { frets: [0, 25] })).toThrow("frets must be within 0-24");
    expect(() => findScaleNotes(parseScale("C D"), { strings: [1, 1], frets: [1, 1] })).toThrow(
      "no notes of C D fall on strings 1, frets 1",
    );
  });

  it("searches every string of a 7- or 8-string tuning", () => {
    const seven = findScaleNotes(parseScale("B minor"), { tuning: parseTuning("BEADGBE"), frets: [0, 0] });
    expect(seven.strings).toEqual([1, 7]);
    expect(seven.markers[0]).toEqual({ string: 7, fret: 0, label: "R", className: "root" });
    const eight = findScaleNotes(parseScale("F# minor"), { tuning: parseTuning("F#BEADGBE"), strings: [8, 8], frets: [0, 2] });
    expect(eight.markers).toEqual([
      { string: 8, fret: 0, label: "R", className: "root" },
      { string: 8, fret: 2, label: "2" },
    ]);
    expect(buildDocument(scaleDocument(eight, { tuning: "F#BEADGBE" }), ".").svg).toMatch(/^<svg/);
  });
});

describe("scaleDocument", () => {
  it("writes a type: scale file that renders", () => {
    const doc = scaleDocument(findScaleNotes(parseScale("A minor pentatonic"), { frets: [5, 8], strings: [1, 1] }));
    expect(doc).toEqual({ type: "scale", label: "A minor pentatonic", notes: "1:5:R:root\n1:8:b3" });
    expect(buildDocument(doc, ".").svg).toMatch(/^<svg/);
  });

  it("writes a type: neck file over the searched frets, with a tuning and no title", () => {
    const doc = scaleDocument(findScaleNotes(parseScale("D major"), { tuning: parseTuning("DADGBE"), frets: [3, 10] }), {
      label: "",
      tuning: "DADGBE",
    });
    expect(doc).toMatchObject({ type: "neck", tuning: "DADGBE", firstFret: 3, lastFret: 10 });
    expect(doc).not.toHaveProperty("label");
    expect(buildDocument(doc, ".").svg).toMatch(/^<svg/);
  });

  it("titles a note list by its notes", () => {
    expect(scaleTitle(parseScale("A C D E G"))).toBe("A C D E G");
  });
});
