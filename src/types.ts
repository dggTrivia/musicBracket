export interface Artist {
  id: string;
  name: string;
}
export interface Album {
  id: string;
  artistIds: string[];
  title: string;
  credit?: string;
  year: number;
  cover: string;
  singles?: boolean;
  defaultSelected?: boolean;
}
export interface Song {
  id: string;
  sourceSongId?: string;
  title: string;
  artistIds: string[];
  albumIds: string[];
  albumId: string;
  duration?: number;
  kind: "song" | "skit" | "interlude";
  quality: number;
  qualityEstimated?: boolean;
  popularity: number;
  streamCount?: number;
  popularitySource?: { streams?: number };
  scoreSource: string;
  youtubeId?: string;
  backupYoutubeId?: string;
}
export interface Catalog {
  artists: Artist[];
  albums: Album[];
  songs: Song[];
  sources?: unknown[];
  issues?: string[];
}
export type BracketMode = "classic" | "albums" | "secondChance";

export interface BracketOptions {
  mode?: BracketMode;
  blind?: boolean;
  artistId: string;
  artistAlbums?: Record<string, string[]>;
  albumIds: string[];
  includeInterludes: boolean;
  verifiedQualityOnly?: boolean;
  startAt40?: boolean;
  size: number;
  first: number;
  second: number;
  randomness: number;
  popularityWeight?: number;
  seed: number;
  name: string;
}
export type MatchSlot =
  { songId: string } | { matchId: string; advance?: "loser" };

export interface Match {
  id: string;
  round: number;
  branch?: "winners" | "losers" | "grandFinal" | "reset";
  slots: MatchSlot[];
}
export interface Definition {
  version: 1;
  id: string;
  createdAt: string;
  options: BracketOptions;
  songs: Song[];
  albums: Album[];
  artist: Artist;
  artists?: Artist[];
  sharedSources?: Record<string, SourceOverride>;
  matches: Match[];
  roundSizes: number[];
}
export interface Pick {
  matchId: string;
  songId: string;
  at: string;
  position?: PlaybackPosition;
}
export interface PlaybackPosition {
  videoId: string;
  seconds: number;
}
export interface Run {
  id: string;
  definition: Definition;
  picks: Pick[];
  updatedAt: string;
}
export interface HistoryEntry {
  id: string;
  name: string;
  artist: string;
  winner: string;
  completedAt: string;
  entrantCount: number;
  full: Blob;
  thumbnail?: Blob;
  summary?: boolean;
  top?: Blob;
  top8?: Blob;
  result?: Run;
  imageTheme?: boolean | "streaming";
}
export interface SourceOverride {
  primary?: string;
  backup?: string;
  start?: number;
  reported?: boolean;
}
export interface Settings {
  favoriteArtists?: string[];
  showSongScores?: boolean;
  appearance?: "soul" | "streaming";
  resumeSongs?: boolean;
  displayScale?: "auto" | "standard" | "large";
  artistPickerView?: "grid" | "list";
  albumPickerView?: "grid" | "list";
  dark: boolean;
  pinned: boolean;
  hover: boolean;
  volume: number;
  delay: number;
}
