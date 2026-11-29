import { describe, it, expect } from "vitest";
import { handleRequest } from "./index";

const find = (body: unknown) => handleRequest("/scale-finder", body);

describe("/scale-finder", () => {
  it("draws a scale chart for a box that fits one, with its fields for the Scale tab", () => {
    const result = find({ scale: "A minor pentatonic", strings: "1-2", frets: "5-8" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.svg).toMatch(/^<svg[\s\S]*A minor pentatonic/);
    expect(result.data.scaleFinder).toEqual({
      chart: "scale",
      label: "A minor pentatonic",
      notes: [
        { string: 2, fret: 5, label: "5" },
        { string: 2, fret: 8, label: "b7" },
        { string: 1, fret: 5, label: "R", className: "root" },
        { string: 1, fret: 8, label: "b3" },
      ],
    });
  });

  it("draws a neck diagram over the default frets, with its range", () => {
    const result = find({ scale: "D major", tuning: "DADGBE", noteLabels: "notes", label: "Drop D" });
    expect(result.ok && result.data.scaleFinder).toMatchObject({
      chart: "neck",
      label: "Drop D",
      tuning: "DADGBE",
      firstFret: 0,
      lastFret: 12,
    });
    expect(result.ok && result.data.scaleFinder?.notes[0]).toEqual({ string: 6, fret: 0, label: "D", className: "root" });
  });

  it("treats blank fields as absent and applies a stylesheet", () => {
    const result = find({ scale: "E minor", strings: " ", frets: "", tuning: "", label: "", stylesheet: ".root { fill: red; }" });
    expect(result.ok && result.data.scaleFinder?.chart).toBe("neck");
    expect(result.ok && result.data.svg).toContain(".root { fill: red; }");
  });

  it("rejects bad requests with readable messages", () => {
    expect(find(null)).toEqual({ ok: false, error: "request body must be a JSON object" });
    expect(find({ scale: " " })).toMatchObject({ ok: false, error: expect.stringMatching(/^scale is required/) });
    expect(find({ scale: "A".repeat(201) })).toMatchObject({ ok: false, error: expect.stringMatching(/too long/) });
    expect(find({ scale: "A major", frets: 5 })).toEqual({ ok: false, error: "frets must be a string" });
    expect(find({ scale: "A major", noteLabels: "degrees" })).toMatchObject({ ok: false, error: expect.stringMatching(/noteLabels must be one of/) });
    expect(find({ scale: "A klezmer" })).toMatchObject({ ok: false, error: expect.stringMatching(/unknown scale "klezmer"/) });
    expect(find({ scale: "A major", frets: "0-30" })).toEqual({ ok: false, error: "frets must be within 0-24" });
    expect(find({ scale: "A major", strings: "1-x" })).toMatchObject({ ok: false, error: expect.stringMatching(/strings must be a number or a range/) });
    expect(find({ scale: "A major", tuning: "Q" })).toMatchObject({ ok: false, error: expect.stringMatching(/invalid note letter/) });
  });
});
