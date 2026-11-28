// Merge chart rows saved from RYM in Chrome. Usage: node scripts/import-rym-charts.mjs <directory> <artist-id>...
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  applyRatings,
  minimumRatingCount,
  normalizeTitle,
} from "./ratings-import.mjs";

const [directory, ...args] = process.argv.slice(2);
const fillMissing = args.includes("--fill-missing");
const artists = args.filter((arg) => arg !== "--fill-missing");
if (!directory || !artists.length)
  throw Error("Supply a chart directory and artist IDs.");
const read = async (file) => JSON.parse(await readFile(file, "utf8"));
const save = (file, value) =>
  writeFile(file, JSON.stringify(value, null, 2) + "\n");
const catalog = await read("public/catalog.json");
const data = await read("public/ratings.json");
const aliases = {
  "hermit-and-the-recluse": "ka-orpheus-vs-the-sirens",
  madvillain: "mf-doom-madvillainy",
  "viktor-vaughn": [
    "mf-doom-vaudeville-villain",
    "mf-doom-vv-2-venomous-villain",
  ],
  "king-geedorah": "mf-doom-take-me-to-your-leader",
  dangerdoom: "mf-doom-the-mouse-and-the-mask",
  "jj-doom": "mf-doom-key-to-the-kuffs",
  d12: ["eminem-devil-s-night", "eminem-d12-world"],
  "bad-meets-evil": "eminem-hell-the-sequel",
  "the-carters": "jay-z-everything-is-love",
};
const key = (record) =>
  `${record.albumId ? `album:${record.albumId}` : record.artistId}:${normalizeTitle(record.title)}`;
const songKeys = (song) => [
  ...song.artistIds.map((artistId) => key({ artistId, title: song.title })),
  key({ albumId: song.albumId, title: song.title }),
];
const supported = new Set(
  catalog.songs
    .filter(
      (song) =>
        !fillMissing || song.qualitySource?.provider !== "Rate Your Music",
    )
    .flatMap(songKeys),
);
const existing = new Map(data.quality.map((record) => [key(record), record]));
const matches = new Map();
const titleAliases = {
  smino: { "Edgar Allen Poe'd Up": "Edgar Allan Poe'd Up" },
};
const retrievedAt = new Date().toISOString().slice(0, 10);
const files = (await readdir(directory)).sort((a, b) =>
  a.localeCompare(b, "en", { numeric: true }),
);
for (const filename of files) {
  const id = filename.match(/^(.+)-\d+\.json$/)?.[1];
  if (!artists.includes(id)) continue;
  const page = await read(path.join(directory, filename));
  if (page.artist !== id || new URL(page.url).hostname !== "rateyourmusic.com")
    throw Error(`Invalid chart metadata in ${filename}`);
  for (const row of page.rows) {
    const scopes = [aliases[id]].flat();
    const record = scopes
      .map((albumId) => ({
        artistId: id,
        albumId,
        title: titleAliases[id]?.[row.title] ?? row.title,
      }))
      .find((candidate) => supported.has(key(candidate)));
    if (!record) continue;
    const slug = key(record);
    if (!supported.has(slug) || matches.has(slug)) continue;
    if (existing.get(slug)?.sourceUrl?.includes("/release/single/")) continue;
    const rating = Number(row.rating);
    const count = String(row.count).replaceAll(",", "").toLowerCase();
    if (!/^\d+(?:\.\d+)?[km]?$/.test(count) || !(rating > 0 && rating <= 5))
      continue;
    const quantity = Number.parseFloat(count);
    const suffix = count.at(-1);
    const multiplier = suffix === "k" ? 1000 : suffix === "m" ? 1000000 : 1;
    const ratingCount = Math.round(quantity * multiplier);
    if (fillMissing && ratingCount < minimumRatingCount) continue;
    const source = new URL(row.sourceUrl);
    if (
      source.hostname !== "rateyourmusic.com" ||
      !source.pathname.startsWith("/song/")
    )
      continue;
    matches.set(slug, {
      ...existing.get(slug),
      ...record,
      rating,
      ratingCount,
      ratingCountDisplay: multiplier === 1 ? undefined : row.count,
      quality: Math.round(rating * 2000) / 100,
      sourceUrl: source.href,
      chartUrl: page.url,
      retrievedAt: page.retrievedAt ?? retrievedAt,
    });
  }
}
data.quality = [...new Map([...existing, ...matches]).values()];
data.updatedAt = retrievedAt;
await save("public/ratings.json", data);
const matchedSongs = catalog.songs.filter((song) => {
  const source = song.qualitySource;
  if (fillMissing && source?.provider === "Rate Your Music")
    return (
      Number.isInteger(source.ratingCount) &&
      source.ratingCount < minimumRatingCount
    );
  return songKeys(song).some((songKey) => matches.has(songKey));
});
const ratedSongs = applyRatings({ ...catalog, songs: matchedSongs }, data)
  .catalog.songs;
const byId = new Map(ratedSongs.map((song) => [song.id, song]));
await save("public/catalog.json", {
  ...catalog,
  songs: catalog.songs.map((song) => {
    const rated = byId.get(song.id);
    return rated
      ? {
          ...song,
          quality: rated.quality,
          qualitySource: rated.qualitySource,
          scoreSource: rated.scoreSource,
        }
      : song;
  }),
});
console.log(`Imported ${matches.size} matching chart entries.`);
