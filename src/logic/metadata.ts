// Reading what yt-dlp and ffprobe say about a video and a profile. Pure functions, no I/O.

/** What the platform says about a post. Fields the platform does not give are null. */
export interface SourceMeta {
  id: string;
  platform: string;
  url: string | null;
  creator: string | null;
  creator_handle: string | null;
  title: string | null;
  caption: string | null;
  /** YYYYMMDD */
  upload_date: string | null;
  duration_s: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  /** The account's followers or subscribers when the video was read. */
  followers: number | null;
  /** ISO time of posting. */
  posted_at: string | null;
}

/** What the file itself says, from ffprobe. */
export interface Probe {
  durationS: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

/** One entry of a profile listing, before anything is downloaded. */
export interface ListedVideo {
  url: string;
  title: string | null;
  views: number | null;
  duration_s: number | null;
  upload_date: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export function isHttpUrl(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

export function isInstagram(url: string): boolean {
  return /^https?:\/\/([a-z0-9-]+\.)*instagram\.com\//i.test(url);
}

/** A TikTok video id holds its posting time in its top 32 bits, which flat listings otherwise lack. */
export function tiktokDate(url: string): string | null {
  const m = /tiktok\.com\/.*\/video\/(\d{15,})/.exec(url);
  if (!m) return null;
  const seconds = Number(BigInt(m[1]!) >> 32n);
  return new Date(seconds * 1000).toISOString().slice(0, 10).replaceAll("-", "");
}

/** yt-dlp's `-J` output to the post's metadata. */
export function metaFromInfo(info: Record<string, unknown>, url: string): SourceMeta {
  const platform = String(info["extractor_key"] ?? info["extractor"] ?? "web").toLowerCase();
  const timestamp = num(info["timestamp"]);
  return {
    id: `${platform}_${String(info["id"] ?? "unknown")}`,
    platform,
    url: str(info["webpage_url"]) ?? url,
    creator: str(info["uploader"]) ?? str(info["channel"]) ?? str(info["creator"]),
    creator_handle: str(info["uploader_id"]) ?? str(info["channel_id"]),
    title: str(info["title"]),
    caption: str(info["description"]),
    upload_date: str(info["upload_date"]) ?? tiktokDate(url),
    duration_s: num(info["duration"]),
    views: num(info["view_count"]),
    likes: num(info["like_count"]),
    comments: num(info["comment_count"]),
    shares: num(info["repost_count"]),
    followers: num(info["channel_follower_count"]),
    posted_at: timestamp !== null ? new Date(timestamp * 1000).toISOString() : null,
  };
}

/** ffprobe's JSON to duration, size and whether there is sound. */
export function parseProbe(json: unknown): Probe {
  const j = json as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
  };
  const video = j.streams?.find((s) => s.codec_type === "video");
  return {
    durationS: Number(j.format?.duration ?? video?.duration ?? 0) || 0,
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    hasAudio: Boolean(j.streams?.some((s) => s.codec_type === "audio")),
  };
}

export function aspectOf(width: number, height: number): "vertical" | "horizontal" | "square" | null {
  if (!width || !height) return null;
  if (height > width * 1.1) return "vertical";
  if (width > height * 1.1) return "horizontal";
  return "square";
}

/** The music the platform names for the post, and whether it is the creator's own sound. */
export function soundOf(info: Record<string, unknown>): { name: string | null; original: boolean | null } {
  const track = str(info["track"]);
  const artists = info["artists"];
  const artist = str(info["artist"]) ?? (Array.isArray(artists) ? str(artists[0]) : null);
  if (!track && !artist) return { name: null, original: null };

  const name = [track, artist].filter(Boolean).join(" - ");
  const uploader = String(info["uploader"] ?? info["uploader_id"] ?? "").toLowerCase();
  const original =
    /original sound|original audio|son original|sonido original|suono originale/i.test(track ?? "") ||
    (!!artist && !!uploader && artist.toLowerCase().includes(uploader));
  return { name, original };
}

/** A flat yt-dlp profile listing to its videos. Channels nest their tabs (Videos, Shorts), so walk them. */
export function listedVideos(info: Record<string, unknown>): ListedVideo[] {
  const entries: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    for (const e of ((node as { entries?: unknown[] })?.entries ?? []) as Record<string, unknown>[]) {
      if (!e) continue;
      if (e["_type"] === "playlist" || (Array.isArray(e["entries"]) && !e["url"])) walk(e);
      else entries.push(e);
    }
  };
  walk(info);

  return entries
    .map((e) => {
      const raw = str(e["url"]) ?? str(e["webpage_url"]) ?? "";
      // YouTube listings give a bare video id instead of a link.
      const url = isHttpUrl(raw) ? raw : raw ? `https://www.youtube.com/watch?v=${raw}` : "";
      return {
        url,
        title: str(e["title"]),
        views: num(e["view_count"]),
        duration_s: num(e["duration"]),
        upload_date: str(e["upload_date"]) ?? tiktokDate(url),
      };
    })
    .filter((e) => e.url);
}

/**
 * Chooses which listed videos to digest. Pinned or old viral posts can predate the creator's
 * current niche, so posts dated before the cutoff are dropped; undated ones are kept.
 */
export function chooseSample(
  listed: ListedVideo[],
  count: number,
  sort: "recent" | "views",
  maxAgeDays: number,
  now: Date,
): ListedVideo[] {
  const cutoff = new Date(now.getTime() - maxAgeDays * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
  const kept = listed.filter((l) => !l.upload_date || l.upload_date >= cutoff);
  if (sort === "views") kept.sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
  return kept.slice(0, count);
}
