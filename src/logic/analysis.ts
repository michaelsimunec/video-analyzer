// What the model is asked to fill in for every video, and the text it is given alongside the
// video. The schema is a closed set of fields and fixed lists of answers, so records stay
// comparable across studies; lists that could miss a case have an "other", "unknown" or "none".
import type { Measures } from "./measures.ts";
import type { SourceMeta } from "./metadata.ts";
import type { Segment } from "./transcript.ts";

// Small builders for JSON Schema, to keep the schema below readable.
const textField = (description?: string) => ({ type: "string", ...(description ? { description } : {}) });
const sec = (description: string) => ({ type: "number", description: `Seconds from the start; -1 if none. ${description}` });
const oneOf = (values: string[], description?: string) => ({ type: "string", enum: values, ...(description ? { description } : {}) });
const list = (description?: string) => ({ type: "array", items: { type: "string" }, ...(description ? { description } : {}) });
const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties) });

// The fields of one analysis. Times are labels against the measured events given in the prompt.
export const ANALYSIS_SCHEMA = obj({
  summary: textField("Two or three plain sentences on what happens in the video."),
  topic: textField(),
  angle: textField("The specific take or promise, in a few words."),
  format: oneOf(["tutorial", "listicle", "demo", "story", "case_study", "opinion", "reaction", "news", "before_after", "behind_the_scenes", "skit", "podcast_clip", "interview", "challenge", "other"]),
  production_style: oneOf(["native", "polished", "mixed", "unknown"], "Native: phone-made, casual. Polished: studio or heavily edited."),
  target_viewer: oneOf(["business_owners", "aspiring_builders", "developers", "job_seekers", "creators", "general_audience", "other"], "Who it is really made for, judged from content and call to action."),
  offer_type: oneOf(["none", "free_resource", "product", "service", "course", "community", "newsletter", "app", "other"]),
  hook: obj({
    spoken: textField("Exact words spoken in the first 3 seconds, empty if none."),
    on_screen_text: textField("Exact text on screen in the first 3 seconds, empty if none."),
    visual: textField("What the viewer sees in the first 3 seconds."),
    first_frame: textField("The very first frame: what is in it, and whether it has text."),
    first_frame_has_text: { type: "boolean" },
    type: oneOf(["question", "callout", "contrarian", "bold_claim", "confession", "if_then", "statistic", "urgency", "result_first", "curiosity_gap", "pain_point", "demo_first", "story", "list", "tutorial_promise", "authority", "other"]),
    time_to_point_s: sec("When the viewer knows what the video is about and why to stay."),
    layers_agree: { type: "boolean", description: "The spoken, on-screen and visual hooks say the same thing." },
    uses_name_or_number: { type: "boolean", description: "A known name, brand, number or price in the hook." },
  }),
  layout: obj({
    primary: oneOf(["face_to_camera", "face_over_screen", "split_screen", "green_screen", "screen_only", "slideshow", "b_roll_voiceover", "interview_podcast", "text_only", "other"]),
    secondary: list("Other layouts used in parts of the video."),
    setting: textField("Where the person is filmed, or the main screen shown."),
    lighting: oneOf(["natural", "studio", "dim", "mixed", "not_applicable"]),
  }),
  people: obj({
    on_screen: { type: "boolean" },
    count: { type: "integer", minimum: 0 },
    first_face_s: sec("When a face first appears."),
    face_share_pct: { type: "integer", minimum: 0, maximum: 100, description: "Rough share of runtime with a face visible." },
    eye_contact_pct: { type: "integer", minimum: 0, maximum: 100, description: "Rough share of runtime looking into the lens." },
    talent: oneOf(["creator", "guest", "actor", "ai_avatar", "none", "unknown"]),
  }),
  captions: obj({
    burned_in: { type: "boolean" },
    style: textField("Font, colour, word by word highlight, position."),
    word_by_word: { type: "boolean" },
  }),
  on_screen_text: list("Key text overlays, in order, quoted exactly."),
  on_screen_title: textField("A title or headline that stays on screen, empty if none."),
  structure: {
    type: "array",
    items: obj({
      start_s: sec("Snap to the nearest measured visual change where one is close."),
      label: textField("Short beat name: hook, setup, problem, point_1, demo, result, payoff, cta."),
      description: textField(),
    }),
  },
  story: obj({
    shape: oneOf(["problem_solution", "list", "before_after", "tutorial_steps", "story_with_stakes", "but_therefore", "contrarian_take", "demo_reveal", "other"]),
    foreshadow: textField("A line early on that promises what is coming, empty if none."),
    rehooks: { type: "array", items: obj({ at_s: sec("When."), line: textField("The words or text that re-grab attention.") }) },
    payoff_at_s: sec("When the main promise is delivered."),
    ends_on_peak: { type: "boolean", description: "It ends right after the payoff rather than winding down." },
    loop_ending: { type: "boolean", description: "The end flows back into the start when it replays." },
  }),
  shows: list("Tools, apps, products and interfaces shown."),
  b_roll: list("Kinds of b-roll: screen recording, stock, film clips, memes, product shots, slides, photos."),
  proof: obj({
    type: oneOf(["live_demo", "results_numbers", "screenshots", "testimonial", "code", "credentials", "none", "other"]),
    specificity: oneOf(["none", "vague", "specific", "quantified"]),
    description: textField(),
  }),
  triggers: obj({
    share: textField("What would make someone send it on, or a direct ask to share; empty if none."),
    save: textField("What makes it worth saving (a list, a template, steps); empty if none."),
    comment: textField("What invites a comment; empty if none."),
    follow: textField("A reason or ask to follow; empty if none."),
  }),
  cta: obj({
    present: { type: "boolean" },
    type: oneOf(["comment_keyword", "link_in_bio", "follow", "dm", "subscribe", "book_call", "product", "community", "share", "save", "none", "other"]),
    text: textField(),
    keyword: textField("The comment or DM keyword, empty if none."),
    at_s: sec("When the main call to action starts."),
    count: { type: "integer", minimum: 0 },
    before_payoff: { type: "boolean" },
  }),
  audio: obj({
    music: oneOf(["none", "background", "trending_track", "original_sound", "unclear"]),
    sound_effects: { type: "boolean" },
    voice: oneOf(["creator", "voiceover", "ai_voice", "none", "unclear"]),
    voice_energy: oneOf(["low", "medium", "high"]),
  }),
  emotion: obj({
    primary: oneOf(["curiosity", "surprise", "humor", "inspiration", "fear", "anger", "joy", "calm", "neutral", "other"]),
    secondary: oneOf(["curiosity", "surprise", "humor", "inspiration", "fear", "anger", "joy", "calm", "neutral", "none"]),
  }),
  editing: obj({
    pace: oneOf(["slow", "medium", "fast"]),
    effects: textField("Zooms, punch-ins, sound effects, memes, transitions."),
    punch_ins: { type: "boolean" },
  }),
  originality: obj({
    kind: oneOf(["original", "repost", "remix", "stitch_or_duet", "compilation", "unknown"]),
    watermark: textField("Another platform's watermark seen, empty if none."),
    ai_visuals: { type: "boolean" },
    ai_voice: { type: "boolean" },
  }),
  packaging: obj({
    search_keyword: textField("The keyword a viewer would search to find it."),
    keyword_everywhere: { type: "boolean", description: "That keyword is spoken, on screen and in the caption." },
    safe_zone_risk: { type: "boolean", description: "Important text sits in the bottom third or on the right edge where the app's buttons cover it." },
  }),
  // For clips cut from someone else's longer video (a podcast, a stream): how the clip was framed,
  // captioned and cut. Original posts answer is_clip false and "not_a_clip" or "none".
  clip: obj({
    is_clip: { type: "boolean", description: "A moment cut from a longer video (podcast, stream, interview, show, talk), usually by someone other than its maker." },
    source_kind: oneOf(["podcast", "livestream", "interview", "talk_or_speech", "tv_or_film", "music_performance", "gameplay", "sports", "vlog", "other", "not_a_clip"]),
    frame_layout: oneOf(
      [
        "full_crop_one_speaker", "crop_follows_speaker", "stacked_speakers", "content_top_filler_bottom", "facecam_over_gameplay",
        "gameplay_over_facecam", "original_wide_with_bars", "original_vertical", "split_reaction", "other", "not_a_clip",
      ],
      "How the source is fitted into the vertical frame. content_top_filler_bottom: the clip above unrelated footage (gameplay, satisfying video). original_wide_with_bars: the 16:9 source kept whole with bars above and below.",
    ),
    background_fill: oneOf(["none", "black", "blurred_copy", "solid_colour", "gameplay_or_filler", "image_or_branding", "other"], "What fills the frame around the source when it does not fill it."),
    source_share_pct: { type: "integer", minimum: 0, maximum: 100, description: "Rough share of the frame's height the source footage takes." },
    title_box: obj({
      present: { type: "boolean", description: "A headline or hook text that stays on screen for most of the clip." },
      text: textField("Quoted exactly, empty if none."),
      style: textField("Box or no box, colours, font weight, emoji, e.g. white box with black bold text."),
      position: oneOf(["top", "upper_middle", "middle", "lower", "none"]),
    }),
    captions: obj({
      position: oneOf(["top_third", "middle", "lower_third", "none"]),
      words_per_card: oneOf(["one", "two_to_three", "four_plus", "full_sentence", "none"]),
      highlight: textField("How the current word or keywords stand out (colour, size, box), empty if none."),
      animation: oneOf(["none", "pop_or_bounce", "typewriter", "fade", "other"]),
      emoji: { type: "boolean", description: "Emoji appear in or beside the captions." },
    }),
    speaker_labels: { type: "boolean", description: "Names or handles shown under or beside the speakers." },
    source_credit: textField("Any credit to the original show or creator on screen or in the caption, empty if none."),
    clipper_branding: textField("The clipping account's own watermark, logo or handle on screen, empty if none."),
    internal_jumps: { type: "integer", minimum: 0, description: "Times the clip jumps to a different point in the source (edits that remove time), judged from the speech and the picture." },
    opens_with: oneOf(["cold_open_mid_moment", "payoff_first_then_setup", "setup_question", "text_context_card", "host_intro", "other"], "How the first seconds put the viewer into the moment."),
    ends_with: oneOf(["cut_on_punchline", "reaction_shot", "cliffhanger", "loops_to_start", "fades_or_winds_down", "outro_or_cta_card", "other"]),
    added_elements: list("What the clipper added on top of the source: zoom on reactions, sound effects, meme inserts, music bed, progress bar, flashes, b-roll, emoji pops."),
    moment_type: oneOf(["funny", "heated_or_conflict", "confession_or_story", "hot_take", "advice_or_insight", "shocking_fact", "reaction", "skill_or_highlight", "emotional", "other", "not_a_clip"], "What kind of moment was chosen."),
  }),
  notable_techniques: list(),
  weaknesses: list(),
  uncertain: list("Anything you could not see or hear clearly, so it can be checked."),
});

export const ANALYSIS_PROMPT = `You are labelling a short social media video for a research dataset about which formats work.
Watch and listen to the whole video. Describe only what is actually in it; do not guess at things you cannot see or hear, and put anything unclear under "uncertain".
Quote spoken words and on-screen text exactly. Times are seconds from the start; use -1 when something does not happen.
The measurements below were taken from the file itself and are correct: use them as the timeline. Label the video against them rather than finding times of your own, and snap beat times to the nearest measured change when one is within a second.
Fill every field of the schema. Use "other", "unknown", "none" or an empty string when something does not fit or is absent.`;


/** The parts of an analysis the pipeline reads directly; the rest is stored as returned. */
export type Analysis = {
  summary?: string;
  target_viewer?: string;
  format?: string;
  production_style?: string;
  hook?: { spoken?: string; on_screen_text?: string; type?: string };
  layout?: { primary?: string };
  emotion?: { primary?: string };
  cta?: { type?: string; keyword?: string; at_s?: number };
  [field: string]: unknown;
};

/** The post's own words, given to the model as context. */
export function analysisContext(meta: Pick<SourceMeta, "title" | "caption">): string {
  const lines = [meta.title && `Title: ${meta.title}`, meta.caption && `Caption: ${meta.caption.slice(0, 1500)}`];
  return lines.filter(Boolean).join("\n") || "None";
}

/**
 * The measured timeline the model labels against: visual changes, first word, on-screen text,
 * faces, the named sound and the local transcript. Grounding the model in measured times keeps
 * it from inventing its own.
 */
export function measuredContext(durationS: number, measures: Measures | null, segments: Segment[]): string {
  const lines = [`Duration: ${Math.round(durationS * 10) / 10} s`];
  if (measures) {
    lines.push(
      `Visual changes (c cut, o overlay or inset, t text), at seconds: ${measures.visual ? measures.visual.events || "none" : "not measured"}`,
      `First spoken word at: ${measures.audio.first_word_s === null ? "no speech" : `${measures.audio.first_word_s} s`}`,
    );
    const v = measures.vision;
    if (v) {
      const text = v.text.lines.map((l) => `[${l.start}-${l.end} ${l.kind}] ${l.text}`).join("\n");
      const facing = v.faces.facing_camera_share === null ? "unknown" : `${Math.round(v.faces.facing_camera_share * 100)}%`;
      lines.push(
        `Text read from the frames (exact apart from misreads of stylised fonts):\n${text.slice(0, 5000) || "none"}`,
        `Faces: in ${Math.round(v.faces.share * 100)}% of sampled frames, first at ${v.faces.first_face_s ?? "never"} s, facing the camera ${facing} of the time.`,
      );
    }
    if (measures.sound.name) lines.push(`Sound named by the platform: ${measures.sound.name}${measures.sound.original ? " (the creator's own)" : ""}`);
  }
  let transcript = segments.map((s) => `[${s.startS.toFixed(1)}] ${s.text}`).join("\n");
  if (transcript.length > 8000) transcript = `${transcript.slice(0, 8000)}\n[transcript cut]`;
  lines.push(`Transcript (local Whisper; may mishear names):\n${transcript || "none"}`);
  return lines.join("\n");
}

/**
 * Keeps every time the model gives inside the video and rounds it to a tenth of a second.
 * -1 means "does not happen" and stays -1. Fields ending in _s are times; _pct and _share are not.
 */
export function clampAnalysisTimes(a: Analysis, durationS: number): Analysis {
  if (!(durationS > 0)) return a;
  const clamp = (x: unknown) =>
    typeof x === "number" && Number.isFinite(x) ? (x < 0 ? -1 : Math.round(Math.min(x, durationS) * 10) / 10) : x;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, /(_s|^at_s|^start_s)$/.test(k) && !/pct|share/.test(k) ? clamp(x) : walk(x)]),
      );
    }
    return v;
  };
  return walk(a) as Analysis;
}
