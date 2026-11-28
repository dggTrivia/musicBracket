import type { Run } from "./types";
export function migrateFallbacks(run: Run): Run {
  const songs = run.definition.songs.map((song) =>
    song.quality === 70 &&
    (song.qualityEstimated || /^Quality: .*estimate/i.test(song.scoreSource))
      ? { ...song, quality: 65, qualityEstimated: true }
      : song,
  );
  return songs.some((song, index) => song !== run.definition.songs[index])
    ? { ...run, definition: { ...run.definition, songs } }
    : run;
}
