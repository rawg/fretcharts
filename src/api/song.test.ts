import { describe, it, expect } from "vitest";
import { handleSong } from "./song";

const TEXT = "# Song\n[Verse]\nG     Am/G  D9\nHello world there\n";

describe("/song", () => {
  it("converts to LaTeX by default and lists the chords", () => {
    const result = handleSong({ text: TEXT, artist: "Me", capo: "2", meter: "3/4" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.format).toBe("latex");
    expect(result.data.output).toMatch(/^\\beginsong\{Song\}\[by=\{Me\}\]\n\\meter\{3\}\{4\}\n\\capo\{2\}\n/);
    expect(result.data.chords).toEqual(["G", "Am/G", "D9"]);
    expect(result.data.triadChords).toEqual(["G", "Am"]);
    expect(result.data.skippedTriadChords).toEqual(["D9"]);
  });

  it("converts to ChordPro after transposing", () => {
    const result = handleSong({ text: TEXT, format: "chordpro", transpose: 2, accidentals: "flat", title: "Override" });
    expect(result.ok && result.data.output).toContain("{title: Override}");
    expect(result.ok && result.data.output).toContain("[A]Hello [Bm/A]world [E9]there");
  });

  it("includes the transposed song laid out as a sheet", () => {
    const result = handleSong({ text: TEXT, transpose: 2, capo: 1 });
    expect(result.ok && result.data.sheet).toEqual({
      title: "Song",
      capo: 1,
      sections: [
        {
          kind: "verse",
          label: "Verse",
          repeat: false,
          lines: [
            [
              { chord: "A", text: "Hello " },
              { chord: "Bm/A", text: "world " },
              { chord: "E9", text: "there" },
            ],
          ],
        },
      ],
    });
  });

  it("treats blank metadata as absent", () => {
    const result = handleSong({ text: TEXT, title: " ", capo: "", meter: "" });
    expect(result.ok && result.data.output).toMatch(/^\\beginsong\{Song\}\n\\beginverse/);
  });

  it("rejects bad requests with readable messages", () => {
    expect(handleSong(null)).toEqual({ ok: false, error: "request body must be a JSON object" });
    expect(handleSong({})).toMatchObject({ ok: false, error: expect.stringContaining("text is required") });
    expect(handleSong({ text: "", format: "pdf" })).toMatchObject({ ok: false, error: expect.stringContaining("format") });
    expect(handleSong({ text: "", transpose: 1.5 })).toMatchObject({ ok: false, error: expect.stringContaining("transpose") });
    expect(handleSong({ text: "", accidentals: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("accidentals") });
    expect(handleSong({ text: "", capo: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("invalid capo") });
    expect(handleSong({ text: "", meter: "4" })).toMatchObject({ ok: false, error: expect.stringContaining("invalid meter") });
    expect(handleSong({ text: "", title: 3 })).toMatchObject({ ok: false, error: "title must be a string" });
    expect(handleSong({ text: "x".repeat(200_001) })).toMatchObject({ ok: false, error: expect.stringContaining("too long") });
  });
});
