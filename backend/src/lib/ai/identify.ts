/**
 * Identifying a film, series or game from a picture, a short clip or the
 * public preview of a shared link. No vendor here: the prompt, the answer's
 * shape and the parsing. `index.ts` sends it; the controller verifies every
 * candidate against the catalogue before anything becomes a card or a link.
 */

export type IdentifyKind = 'film' | 'series' | 'game';
export type Confidence = 'high' | 'medium' | 'low';

export interface IdentifyCandidate {
  title: string;
  year: string | null;
  kind: IdentifyKind;
  confidence: Confidence;
  evidence: string;
  scene: string | null;
}

export interface IdentifyAnswer {
  reply: string;
  candidates: IdentifyCandidate[];
  needMore: string | null;
}

export type IdentifySource = 'image' | 'video' | 'link';

/** What the model was actually given, so it never claims more than that. */
export function identifyPrompt(source: IdentifySource, note: string, linkPreview?: { title: string; caption: string; hasImage: boolean }): string {
  const what =
    source === 'image'
      ? 'You were given one image the user uploaded (usually a screenshot).'
      : source === 'video'
        ? 'You were given a short video clip the user uploaded, with its sound if it has any.'
        : linkPreview?.hasImage
          ? 'You could NOT watch the linked video. You were given only its public preview: the thumbnail image and the caption below.'
          : 'You could NOT watch the linked video and there was no thumbnail. You were given only the caption below.';
  const preview = linkPreview
    ? `\nPublic preview of the link:\nTitle: ${linkPreview.title || '(none)'}\nCaption: ${linkPreview.caption || '(none)'}\n`
    : '';
  return `Identify which film, series or video game this comes from.
${what}${preview}
The user's note: ${note || '(none)'}

Rules:
- Use only what is actually visible, audible or written: faces you are confident
  about, costumes, locations, title cards, on-screen text, dialogue, the caption.
- Never say you watched or heard something you were not given.
- Give at most 3 candidates, most likely first. Only include a title you believe
  really exists. If nothing is a plausible match, return no candidates.
- confidence: "high" only when there is a clear signal (a title card, a famous
  scene, a named character, a caption naming it); "medium" when several details
  fit; "low" for a guess.
- evidence: one short sentence on what points to it, in the user's language.
- scene: name the specific scene or moment only if the evidence really supports
  it; otherwise null. Never invent a timestamp.
- needMore: if you are not confident, a short request for what would help (another
  frame, a line of dialogue, an actor's name, where they saw it); otherwise null.
- reply: 1-3 friendly sentences in the user's language (Persian in Persian
  script, Turkish in Turkish, otherwise English; if the user wrote no note, use
  English unless the caption is clearly in another language). Say how sure you
  are. Do not repeat the evidence: the app lists each candidate with its
  evidence under your reply. Do not use square brackets.`;
}

/** Gemini's responseSchema dialect (an OpenAPI subset). */
export const IDENTIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    candidates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          year: { type: 'STRING', nullable: true },
          kind: { type: 'STRING', enum: ['film', 'series', 'game'] },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
          evidence: { type: 'STRING' },
          scene: { type: 'STRING', nullable: true },
        },
        required: ['title', 'kind', 'confidence', 'evidence'],
      },
    },
    needMore: { type: 'STRING', nullable: true },
  },
  required: ['reply', 'candidates'],
} as const;

const KINDS: IdentifyKind[] = ['film', 'series', 'game'];
const LEVELS: Confidence[] = ['high', 'medium', 'low'];
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Defensive even though the output is schema-constrained: a bad field drops, never throws. */
export function parseIdentifyAnswer(raw: string): IdentifyAnswer {
  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    /* falls through to an empty answer */
  }
  const candidates: IdentifyCandidate[] = [];
  for (const c of Array.isArray(data.candidates) ? data.candidates : []) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const title = text(o.title, 200);
    const kind = KINDS.includes(o.kind as IdentifyKind) ? (o.kind as IdentifyKind) : null;
    if (!title || !kind) continue;
    const year = /^\d{4}$/.test(text(o.year, 10)) ? text(o.year, 4) : null;
    candidates.push({
      title,
      year,
      kind,
      confidence: LEVELS.includes(o.confidence as Confidence) ? (o.confidence as Confidence) : 'low',
      evidence: text(o.evidence, 300),
      scene: text(o.scene, 200) || null,
    });
    if (candidates.length === 3) break;
  }
  return { reply: text(data.reply, 1200), candidates, needMore: text(data.needMore, 300) || null };
}

/** A rough script check, for the few sentences written without the model. */
export type Lang = 'fa' | 'tr' | 'en';
export function guessLanguage(s: string): Lang {
  if (/[؀-ۿ]/.test(s)) return 'fa';
  if (/[ğĞışŞİçÇöÖüÜ]/.test(s) || /\b(bu|ne|hangi|film|dizi|oyun|mı|mi)\b/i.test(s) && /[ıİğş]/.test(s)) return 'tr';
  return 'en';
}

const STRINGS = {
  en: {
    restricted: "I couldn't open that link: it looks private, removed, or behind Instagram's login, so I haven't seen the clip. Upload a screenshot or a short video of it instead, and add anything you remember (a line, an actor, where you saw it).",
    notInstagram: 'I can only open Instagram post and reel links. For anything else, upload a screenshot or a short video instead.',
    unverified: "couldn't confirm this in Velvet's catalogue, so there's no link",
    level: { high: 'Very likely', medium: 'Possible match', low: 'A guess' },
    scene: 'Scene',
    none: "I couldn't identify this with any confidence.",
    more: 'Could you send another frame, a line of dialogue, or an actor you recognised?',
  },
  fa: {
    restricted: 'نتونستم این لینک رو باز کنم: به نظر خصوصی یا حذف شده یا پشت صفحه‌ی ورود اینستاگرامه، پس کلیپ رو ندیدم. به جاش یه اسکرین‌شات یا ویدیوی کوتاه ازش بفرست و هرچی یادته بنویس (یه دیالوگ، یه بازیگر، یا اینکه کجا دیدیش).',
    notInstagram: 'فقط لینک پست‌ها و ریلزهای اینستاگرام رو می‌تونم باز کنم. برای بقیه، یه اسکرین‌شات یا ویدیوی کوتاه بفرست.',
    unverified: 'توی کاتالوگ Velvet پیداش نکردم، برای همین لینکی نداره',
    level: { high: 'به احتمال زیاد', medium: 'شاید همین باشه', low: 'یه حدس' },
    scene: 'صحنه',
    none: 'نتونستم با اطمینان تشخیصش بدم.',
    more: 'می‌تونی یه فریم دیگه، یه دیالوگ، یا اسم بازیگری که شناختی رو بفرستی؟',
  },
  tr: {
    restricted: "Bu bağlantıyı açamadım: gizli, kaldırılmış ya da Instagram girişinin arkasında görünüyor, bu yüzden klibi görmedim. Onun yerine bir ekran görüntüsü veya kısa bir video yükle ve hatırladığın bir şeyi ekle (bir replik, bir oyuncu, nerede gördüğün).",
    notInstagram: 'Yalnızca Instagram gönderi ve reels bağlantılarını açabiliyorum. Diğerleri için bir ekran görüntüsü veya kısa video yükle.',
    unverified: "Velvet kataloğunda doğrulayamadım, bu yüzden bağlantı yok",
    level: { high: 'Büyük olasılıkla', medium: 'Olası eşleşme', low: 'Bir tahmin' },
    scene: 'Sahne',
    none: 'Bunu güvenle tanımlayamadım.',
    more: 'Başka bir kare, bir replik ya da tanıdığın bir oyuncuyu gönderebilir misin?',
  },
} as const;

export const identifyStrings = (lang: Lang) => STRINGS[lang];
