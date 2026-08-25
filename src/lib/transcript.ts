// Shared YouTube transcript helpers, used by both the background service worker
// and the content script. Keeping these in one place removes the caption-track
// selection / XML-parsing / entity-decoding logic that used to be duplicated
// three times across the codebase.

export interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  vssId?: string;
}

export interface TranscriptSegment {
  start: number;
  text: string;
}

export interface TranscriptResult {
  transcript: string;
  segments: TranscriptSegment[];
}

interface PlayerResponseShape {
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: CaptionTrack[];
    };
  };
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/** Decode the small set of XML/HTML entities that appear in caption payloads. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITY_MAP[m] ?? m);
}

/** Pull the caption track list out of a YouTube player-response object. */
export function getCaptionTracks(playerResponse: unknown): CaptionTrack[] {
  const pr = playerResponse as PlayerResponseShape | null | undefined;
  return pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
}

/**
 * Pick the best caption track. Preference order: Korean (auto), Korean,
 * English (auto), English, any auto-generated track, then the first track.
 * `a.` is YouTube's vssId prefix for auto-generated captions.
 */
export function selectCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | undefined {
  const isAuto = (t: CaptionTrack) => !!t.vssId && t.vssId.startsWith('a.');
  return (
    tracks.find((t) => t.languageCode === 'ko' && isAuto(t)) ||
    tracks.find((t) => t.languageCode === 'ko') ||
    tracks.find((t) => t.languageCode === 'en' && isAuto(t)) ||
    tracks.find((t) => t.languageCode === 'en') ||
    tracks.find((t) => isAuto(t)) ||
    tracks[0]
  );
}

/**
 * Parse a YouTube timedtext XML payload (both the legacy `<text start=...>` and
 * the newer `<p t=...>` shapes) into a flat transcript string plus timed
 * segments. Regex-based so it works in the service worker where DOMParser is
 * unavailable, and in the content script alike.
 */
export function parseTranscriptXml(xml: string): TranscriptResult {
  const nodeRegex = /<(text|p)([^>]*?)>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  let transcript = '';
  const segments: TranscriptSegment[] = [];

  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs = match[2];
    const content = match[3];
    if (!content) continue;

    const innerText = content.replace(/<[^>]+>/g, '');
    const decoded = decodeEntities(innerText).trim();
    if (decoded.length === 0) continue;

    transcript += decoded + ' ';

    let start = 0;
    const startMatch = attrs.match(/start="([^"]+)"/) || attrs.match(/start='([^']+)'/);
    const tMatch = attrs.match(/t="([^"]+)"/) || attrs.match(/t='([^']+)'/);
    if (startMatch) {
      start = parseFloat(startMatch[1]);
    } else if (tMatch) {
      start = parseFloat(tMatch[1]) / 1000;
    }
    segments.push({ start, text: decoded });
  }

  return { transcript: transcript.trim(), segments };
}

/** Normalize an unknown error into a readable message. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    return String((e as { message: unknown }).message);
  }
  return String(e);
}
