const sources = import.meta.glob("../../examples/*.music.js", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** One file in examples/: a song as one model wrote it. */
export interface Example {
  id: string;
  /** The song this is a version of, e.g. "melange" for melange-neon. */
  song: string;
  /** The model that wrote it ("fable", "neon", "astra"), or "" for a lone file. */
  model: string;
  title: string;
  kind: string;
  text: string;
  color: string;
  source: string;
}

/** A song and every version of it, listed once in the picker. */
export interface Song {
  id: string;
  title: string;
  kind: string;
  text: string;
  color: string;
  versions: Example[];
}

/** The models in the order their versions are listed. */
const models = ["fable", "neon", "astra"];

/** Optional presentation details; any other example file still appears in the picker. */
const known: Record<
  string,
  Pick<Song, "kind" | "text" | "color"> & { notes: Record<string, string> }
> = {
  kanal: {
    kind: "Dark synth",
    text: "Synth arps down in the tunnels.",
    color: "#ff5468",
    notes: {
      fable: "Interlocking arps open in the dark.",
      neon: "Noir arps, an 80s snare.",
      astra: "A 3+3+2 pulse arp, footsteps.",
    },
  },
  melange: {
    kind: "Progressive house",
    text: "A folk hook over a house drop.",
    color: "#ffaa3c",
    notes: {
      fable: "A folky hook over pumping supersaws.",
      neon: "Piano chops, a big drop.",
      astra: "A piano reel, a whistle drop.",
    },
  },
  wolkerl: {
    kind: "Future bass",
    text: "Vocal chops among the clouds.",
    color: "#9ff0d6",
    notes: {
      fable: "Leaping vocal chops, shimmering chords.",
      neon: "Vowels on their own notes.",
      astra: "Four vowels, a harp break.",
    },
  },
  krampus: {
    kind: "Hardstyle",
    text: "A distorted kick, a winter drop.",
    color: "#e8e9ec",
    notes: {
      fable: "A distorted kick that plays the bass.",
      neon: "Two drops, three-layer kick.",
      astra: "A bell call in the snow.",
    },
  },
  dahoam: {
    kind: "Hometown theme",
    text: "Marimba and flute, back home.",
    color: "#3ee0b0",
    notes: {
      fable: "A marimba tune, a flute answer.",
      neon: "Marimba, flute, kalimba.",
      astra: "F major, a flute bridge.",
    },
  },
  servus: {
    kind: "Boot ident",
    text: "A console boot ident, played once.",
    color: "#3cc8ec",
    notes: {
      fable: "A swell, a boom, glass in a big hall.",
      neon: "Dark to bright on one boom.",
      astra: "One strike, chimes and bells.",
    },
  },
};
const fallbackColors = ["#9ff0d6", "#ff9aa6", "#a3a7b0", "#ffaa3c"];

const titleOf = (source: string, id: string) =>
  /title\s*:\s*["'`]([^"'`]+)["'`]/.exec(source)?.[1] ??
  id.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Splits "melange-neon" into its song and model; other names are a song of their own. */
const splitId = (id: string) => {
  const match = /^(.+)-([a-z]+)$/.exec(id);
  return match && models.includes(match[2]!)
    ? { song: match[1]!, model: match[2]! }
    : { song: id, model: "" };
};

const rank = (list: string[], value: string) => {
  const i = list.indexOf(value);
  return i < 0 ? list.length : i;
};

export const modelName = (model: string) =>
  model ? model[0]!.toUpperCase() + model.slice(1) : "Open";

const files = Object.entries(sources).map(([path, source]) => {
  const id = /([^/]+)\.music\.js$/.exec(path)![1]!;
  return { id, source, ...splitId(id) };
});

const songOrder = Object.keys(known);
export const songs: Song[] = [...new Set(files.map((f) => f.song))]
  .sort((a, b) => rank(songOrder, a) - rank(songOrder, b) || a.localeCompare(b))
  .map((song, i) => {
    const meta = known[song];
    const color = meta?.color ?? fallbackColors[i % fallbackColors.length]!;
    const versions = files
      .filter((f) => f.song === song)
      .sort(
        (a, b) =>
          rank(models, a.model) - rank(models, b.model) ||
          a.model.localeCompare(b.model),
      )
      .map(({ id, source, model }): Example => {
        const comment = /^\s*\/\/\s*(.+)$/m.exec(source)?.[1];
        return {
          id,
          song,
          model,
          source,
          title: titleOf(source, id),
          kind: meta?.kind ?? "Sketch",
          text:
            meta?.notes[model] ??
            comment ??
            "A composition in the examples folder.",
          color,
        };
      });
    const title = versions[0]!.title.replace(/\s*\([^)]*\)$/, "");
    return {
      id: song,
      title,
      kind: meta?.kind ?? "Sketch",
      text: meta?.text ?? versions[0]!.text,
      color,
      versions,
    };
  });

export const examples: Example[] = songs.flatMap((s) => s.versions);

export const exampleById = (id: string) => examples.find((e) => e.id === id);
