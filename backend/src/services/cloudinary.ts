import { v2 as cloudinary } from 'cloudinary';

import { configured, env } from '../config/env';

/**
 * Profile-photo uploads.
 *
 * The browser sends a data URL to our API and we forward it to Cloudinary, so
 * the API secret never reaches the client. Uploads are square-cropped on
 * Cloudinary's side because every avatar in the UI is a circle — doing it at
 * upload time means the transform isn't recomputed on each render.
 */

export class UploadNotConfiguredError extends Error {
  constructor() {
    super('Image uploads are not configured on this server');
    this.name = 'UploadNotConfiguredError';
  }
}

let ready = false;

function configure() {
  if (!configured.cloudinary()) throw new UploadNotConfiguredError();
  if (ready) return;
  cloudinary.config({
    cloud_name: env.cloudinaryCloudName,
    api_key: env.cloudinaryApiKey,
    api_secret: env.cloudinaryApiSecret,
    secure: true,
  });
  ready = true;
}

/** Data URLs only, and only the formats a browser will actually produce. */
const DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/**
 * 5MB of actual image, enforced server-side.
 *
 * base64 inflates by 4/3, so the ceiling is expressed on the decoded size and
 * converted — writing the encoded number directly is how a "5MB limit" quietly
 * becomes 3.75MB. The client checks too, but that check is a courtesy: this one
 * is the limit, because the client is not trustworthy.
 */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil((MAX_IMAGE_BYTES * 4) / 3);

export function isValidImageDataUrl(v: unknown): v is string {
  // Type check first: DATA_URL_RE also pins the MIME type to real image formats,
  // so a `data:text/html` payload never reaches Cloudinary.
  return typeof v === 'string' && v.length <= MAX_BASE64_LENGTH && DATA_URL_RE.test(v);
}

/**
 * 3MB of actual audio, enforced the same way as the image ceiling above.
 *
 * Generous for what it holds: a voice note is Opus at roughly 32kbps, so the
 * two-minute cap the recorder enforces lands near 500KB. The headroom is for
 * browsers that fall back to a fatter container, not for longer clips.
 */
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const MAX_AUDIO_BASE64_LENGTH = Math.ceil((MAX_AUDIO_BYTES * 4) / 3);

/**
 * Audio data URLs, with the codec parameter MediaRecorder attaches.
 *
 * `MediaRecorder` labels its output `audio/webm;codecs=opus`, and that
 * parameter survives into the data URL FileReader produces — so a pattern
 * written for a bare MIME type rejects every real recording Chrome makes.
 * Safari emits `audio/mp4`, Firefox `audio/ogg`; all three are listed.
 */
const AUDIO_DATA_URL_RE =
  /^data:audio\/(webm|ogg|mp4|mpeg|wav|aac|x-m4a)(?:;\s*[\w-]+=(?:"[^";,]*"|[\w.-]+))*;base64,[A-Za-z0-9+/=]+$/i;

/*
 * The `\s*` and the quoted value are not decoration. Safari labels its
 * recordings `audio/webm; codecs=opus` and `audio/mp4; codecs=mp4a.40.2` —
 * with a space — and before this accepted it, every voice note recorded on an
 * iPhone was refused with "That recording could not be read", whatever was
 * said and in whatever language. Quoted values (`codecs="opus"`) are what the
 * MIME grammar allows, so they are accepted too.
 */

export function isValidAudioDataUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_AUDIO_BASE64_LENGTH && AUDIO_DATA_URL_RE.test(v);
}

/**
 * Drops MIME parameters from a data URL, keeping the base type.
 *
 *   data:audio/webm;codecs=opus;base64,…  →  data:audio/webm;base64,…
 *
 * Cloudinary's API rejects a data URL whose MIME type carries **any**
 * parameter with `400 Unsupported source URL` — measured, not assumed: the
 * same bytes upload fine as `audio/wav` and fail as `audio/wav;codecs=1`.
 * Every Chrome recording arrives as `audio/webm;codecs=opus`, so without this
 * every voice note fails.
 *
 * Stripping is safe because the parameter is only a hint about the container's
 * contents. Cloudinary probes the actual bytes to determine format and
 * duration, so removing the label changes nothing about what gets stored.
 *
 * Validation still *accepts* the parameter — see `AUDIO_DATA_URL_RE`. Rejecting
 * it there would mean refusing exactly what browsers produce; the right place
 * to normalise is at the boundary with the vendor that cannot read it.
 */
export function stripMimeParams(dataUrl: string): string {
  return dataUrl.replace(
    /^data:([\w-]+\/[\w.+-]+)(?:;\s*[\w-]+=(?:"[^";,]*"|[^;,]+))*;base64,/,
    'data:$1;base64,',
  );
}

/**
 * Where message media lives, and the blast radius of a delete.
 *
 * These are the folders the two uploaders write to **and** the prefix every
 * destroy is checked against, deliberately the same constants — a guard that
 * hardcoded its own copy of the path would stop matching the moment an upload
 * folder was renamed, and would fail open.
 */
export const MESSAGE_IMAGE_FOLDER = 'velvet/messages/images';
export const MESSAGE_AUDIO_FOLDER = 'velvet/messages/audio';
const MESSAGE_MEDIA_PREFIX = 'velvet/messages/';

/**
 * Whether a public id is one this system is allowed to destroy.
 *
 * Avatars live at `velvet/avatars/<userId>` and are **deterministic and
 * shared** — one asset per user, overwritten in place. A parse that wandered
 * out of the messages tree and handed an avatar id to `destroy` would delete
 * a live profile photo, and nothing downstream would notice, because a
 * best-effort deleter swallows its own errors by design.
 *
 * So the prefix is checked on both paths, not just the derived one. The stored
 * id is server-written and trustworthy today, but "trustworthy today" is not
 * something a destructive call should rest on when the check costs nothing.
 * `..` is rejected outright rather than resolved: no legitimate id contains it.
 */
export function isDestroyableMessageMedia(publicId: string): boolean {
  if (!publicId.startsWith(MESSAGE_MEDIA_PREFIX)) return false;
  return !publicId.split('/').includes('..');
}

/** What an upload gives back. Nulls where the dimension doesn't apply. */
export interface UploadedMedia {
  url: string;
  width: number | null;
  height: number | null;
  /** Seconds. Cloudinary probes the file, so this is measured, not claimed. */
  duration: number | null;
  /**
   * The id Cloudinary assigned, read straight off the upload response.
   *
   * Not passing a `public_id` **into** the upload and reading the one that
   * comes **back** are unrelated: the first is an assignment policy (see
   * `uploadMessageImage` for why messages must not have a deterministic id),
   * the second is just recording what was assigned. Without it a message can
   * be retracted but its asset stays on the CDN forever.
   */
  publicId: string | null;
  /** `'image'` or `'video'` — audio rides the video pipeline. */
  resourceType: string | null;
}

/**
 * A photo sent in a conversation.
 *
 * Unlike an avatar this gets **no `public_id`**: every message is its own
 * asset, and a deterministic id would make each new photo overwrite the last
 * one — silently rewriting the history of the thread.
 *
 * Not cropped, only bounded. A screenshot and a portrait are both legitimate
 * here, so the transform limits the long edge and leaves the aspect alone.
 */
export async function uploadMessageImage(dataUrl: string): Promise<UploadedMedia> {
  configure();

  // Normalised for the same reason as audio: a parameter on the MIME type is
  // rare from a file input but fatal when it happens.
  const result = await cloudinary.uploader.upload(stripMimeParams(dataUrl), {
    folder: MESSAGE_IMAGE_FOLDER,
    resource_type: 'image',
    transformation: [
      { width: 1600, height: 1600, crop: 'limit' },
      { quality: 'auto', fetch_format: 'auto' },
    ],
  });

  return {
    url: result.secure_url,
    width: result.width ?? null,
    height: result.height ?? null,
    duration: null,
    publicId: result.public_id ?? null,
    resourceType: result.resource_type ?? 'image',
  };
}

/**
 * A voice note.
 *
 * `resource_type: 'video'` is not a mistake — Cloudinary has no separate audio
 * bucket, and audio files are handled by the video pipeline. Uploading one as
 * `'raw'` would store the bytes but give back no duration and no streaming URL.
 */
/** True for the MP4/AAC family Safari records, which needs no AAC copy. */
export function isMp4Audio(dataUrl: string): boolean {
  return /^data:audio\/(mp4|aac|x-m4a)[;,]/.test(dataUrl);
}

export async function uploadMessageAudio(dataUrl: string): Promise<UploadedMedia> {
  configure();

  // MUST be normalised: Cloudinary 400s on the `;codecs=opus` every browser
  // recording carries. See `stripMimeParams`.
  const normalised = stripMimeParams(dataUrl);
  const result = await cloudinary.uploader.upload(normalised, {
    folder: MESSAGE_AUDIO_FOLDER,
    resource_type: 'video',
    /**
     * The AAC copy, made now rather than on first play. A browser that cannot
     * decode the original (an older iPhone and a Chrome WebM, say) falls back
     * to `.m4a`, and a copy Cloudinary has to transcode on that request comes
     * back without byte-range support — which iPhone Safari needs before it
     * will play audio at all. Asynchronous, so the upload does not wait for it.
     * Skipped when the original is already MP4/AAC: that one plays everywhere.
     */
    ...(isMp4Audio(normalised) ? {} : { eager: [{ format: 'm4a' }], eager_async: true }),
  });

  return {
    url: result.secure_url,
    width: null,
    height: null,
    // Cloudinary probes the container; round to avoid 7.0000001s in the UI.
    duration: typeof result.duration === 'number' ? Math.round(result.duration * 10) / 10 : null,
    publicId: result.public_id ?? null,
    // Echoed back rather than hardcoded, but defaulted to the type we asked
    // for: destroying audio as 'image' finds nothing and reports success.
    resourceType: result.resource_type ?? 'video',
  };
}

/**
 * Recovers a public id from a delivery URL, for media stored before
 * `mediaPublicId` existed.
 *
 * This is a **fallback only**. Parsing a vendor URL is brittle by nature — the
 * transformation list, the version segment and the format suffix are all
 * Cloudinary's to change — so it is acceptable here, where the alternative is
 * an asset that can never be deleted, and not acceptable on the primary path,
 * where the id is simply reported by the upload response.
 *
 * Shape being read:
 *   /<cloud>/<resource_type>/upload/<transforms…>/v<version>/<folder…>/<name>.<ext>
 *
 * The version segment is the anchor: everything before it is transformations
 * and everything after it is the id. Matching on that is far steadier than
 * trying to recognise transformation syntax, which is why the no-version case
 * below is the degraded branch rather than the main one.
 */
export function derivePublicId(
  url: string,
): { publicId: string; resourceType: string } | null {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);

    const uploadAt = parts.indexOf('upload');
    if (uploadAt < 1) return null;

    const resourceType = parts[uploadAt - 1];
    if (!['image', 'video', 'raw'].includes(resourceType)) return null;

    let rest = parts.slice(uploadAt + 1);
    const versionAt = rest.findIndex((s) => /^v\d+$/.test(s));
    rest =
      versionAt >= 0
        ? rest.slice(versionAt + 1)
        : // No version in the URL: drop anything shaped like a transformation
          // (`w_1600`, `q_auto,f_auto`) and hope the remainder is the id.
          rest.filter((s) => !/^[a-z]{1,3}_/.test(s));

    if (!rest.length) return null;

    const joined = rest.join('/');
    // For image and video the format suffix is not part of the id. For raw it
    // is, which is why the strip is conditional rather than unconditional.
    const publicId = resourceType === 'raw' ? joined : joined.replace(/\.[^./]+$/, '');
    if (!publicId) return null;

    /**
     * The parse succeeding is not permission to delete. A URL from anywhere
     * else on this Cloudinary account — an avatar above all — parses perfectly
     * well and yields a real, destroyable id. Refusing anything outside the
     * messages tree is what keeps a fallback parser from reaching an asset it
     * was never meant to touch.
     */
    if (!isDestroyableMessageMedia(publicId)) return null;

    return { publicId, resourceType };
  } catch {
    return null;
  }
}

/**
 * What became of a message's asset.
 *
 * A boolean used to carry this, and it could not tell "destroyed" from "still
 * on Cloudinary with nothing pointing at it" — so the second went unrecorded.
 * The caller writes every `stranded` result down (`services/strandedMedia.ts`).
 */
export type DestroyResult =
  /** Destroyed now, or already absent — either way the outcome asked for. */
  | { outcome: 'destroyed' | 'gone' }
  /** The message carried no media. */
  | { outcome: 'none' }
  /** Still on Cloudinary, and the message no longer references it. Sweep it. */
  | { outcome: 'stranded'; reason: string; publicId: string | null; resourceType: string | null }
  /**
   * Named an asset outside the messages tree, so it was not touched. Not
   * `stranded` on purpose: that list exists to be swept, and it must never
   * name an avatar.
   */
  | { outcome: 'refused'; publicId: string };

/**
 * Removes the asset behind a message, if it has one.
 *
 * Two layers, in order: the id recorded at upload, then the id parsed out of
 * the URL. The stored resource type is preferred over the derived one because
 * a voice note lives under `video` — destroying it as `image` finds nothing
 * and reports success, which is the quiet failure this helper exists to avoid.
 *
 * **Never throws and never blocks the caller's response.** A retraction that
 * succeeded in the database but failed at the CDN is a stranded file to sweep
 * up later; a retraction that 500s because the CDN was unreachable is a
 * message the user was told they could not take back. What it returns says
 * which of those happened, so the stranded case can be recorded rather than
 * only logged.
 */
export async function destroyMedia(message: {
  mediaUrl?: string | null;
  mediaPublicId?: string | null;
  mediaResourceType?: string | null;
}): Promise<DestroyResult> {
  let publicId = message.mediaPublicId ?? null;
  let resourceType = message.mediaResourceType ?? null;
  const stranded = (reason: string): DestroyResult => ({
    outcome: 'stranded',
    reason,
    publicId,
    resourceType,
  });

  try {
    if (!message.mediaUrl && !message.mediaPublicId) return { outcome: 'none' };

    if (!publicId) {
      const derived = message.mediaUrl ? derivePublicId(message.mediaUrl) : null;
      if (!derived) {
        console.warn(`cloudinary destroy: no public id for ${message.mediaUrl}`);
        return stranded('no public id stored, and none could be derived from the URL');
      }
      publicId = derived.publicId;
      resourceType = resourceType ?? derived.resourceType;
    }

    /**
     * Checked again for the stored path. `derivePublicId` already refuses
     * anything outside the messages tree, so this only bites when the id came
     * from the database — but that is exactly the case worth guarding: a
     * destroy is irreversible, and this is the last point before it happens.
     */
    if (!isDestroyableMessageMedia(publicId)) {
      console.warn(`cloudinary destroy refused: ${publicId} is outside ${MESSAGE_MEDIA_PREFIX}`);
      return { outcome: 'refused', publicId };
    }

    // Resolved before this check, not after, so the record names the asset.
    if (!configured.cloudinary()) return stranded('Cloudinary is not configured on this server');

    const type = resourceType ?? 'image';

    /**
     * An escape hatch for checking the resolution by eye before anything is
     * destroyed. `MEDIA_DESTROY_DRYRUN=true` logs what *would* be destroyed
     * and stops — which matters most for the derived path, where a misparsed
     * id would either miss the asset or, worse, name a different one. The
     * asset is still there afterwards, so it is recorded like any other.
     */
    if (String(process.env.MEDIA_DESTROY_DRYRUN).toLowerCase() === 'true') {
      console.log(
        `[dry run] cloudinary destroy → public_id=${publicId}  resource_type=${type}  ` +
          `source=${message.mediaPublicId ? 'stored' : 'derived-from-url'}`,
      );
      return stranded('MEDIA_DESTROY_DRYRUN is set');
    }

    configure();
    const res = (await cloudinary.uploader.destroy(publicId, {
      resource_type: type,
      invalidate: true,
    })) as { result?: string };

    if (res.result === 'ok') return { outcome: 'destroyed' };
    // 'not found' is not an error worth shouting about: the asset is gone,
    // which is the outcome asked for.
    if (res.result === 'not found') return { outcome: 'gone' };

    console.warn(`cloudinary destroy: ${publicId} returned ${String(res.result)}`);
    return stranded(`Cloudinary answered "${String(res.result)}"`);
  } catch (err) {
    console.error('cloudinary destroy failed:', err);
    return stranded(`destroy threw: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Deterministic — one asset per user. Lets a replacement overwrite in place. */
export const avatarPublicId = (userId: string) => `velvet/avatars/${userId}`;

/** Uploads a data URL and returns the secure CDN url. */
export async function uploadProfilePhoto(dataUrl: string, userId: string): Promise<string> {
  configure();

  const result = await cloudinary.uploader.upload(dataUrl, {
    folder: 'velvet/avatars',
    // One asset per user: a new upload replaces the old rather than accumulating.
    public_id: userId,
    overwrite: true,
    invalidate: true,
    resource_type: 'image',
    transformation: [
      { width: 512, height: 512, crop: 'fill', gravity: 'face' },
      { quality: 'auto', fetch_format: 'auto' },
    ],
  });

  return result.secure_url;
}
