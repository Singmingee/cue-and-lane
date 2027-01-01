/*
 * CUE & LANE v1.6 — funny non-AI monitor animations (35 clips · LottieFiles · Lottie Simple License).
 *
 * Every roll — including an ordinary 1–9 pin OPEN roll — picks one random clip from the pool that
 * matches the outcome. The GIFs were converted with ffmpeg to lightweight 512×326 / 15 fps / muted
 * H.264 MP4s (contain layout over a darkened blur, so no character is ever cropped on the 1.568:1
 * glass). No AI-generated artwork is used anywhere in this pool.
 *
 *   FUNNY_POOLS[kind] → array of clip ids       pickFunnyClip(kind, lastId, rand) → clip object
 *   FUNNY_CLIPS        → flat list of all 35    FunnyPicker → remembers the last clip to avoid repeats
 */

export const FUNNY_KINDS = ['strike', 'double', 'turkey', 'spare', 'open', 'gutter', 'split'];
export const FUNNY_LICENSE = 'Lottie Simple License (FL 9.13.21)';

export const FUNNY_CLIPS = [
  { id: "strike_wumpus_cheers", kind: "strike", name: "Wumpus series - wumpus cheers", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-cheers-oGx208uGFz", file: "assets/crt/funny/strike_wumpus_cheers.mp4", dur: 3.0, w: 576, h: 328, bytes: 149375 },
  { id: "strike_cartoon_explosion", kind: "strike", name: "Cartoon explosion", creator: "Ivan Kuznetsov", page: "https://lottiefiles.com/free-animation/cartoon-explosion-sYPNbqTOdd", file: "assets/crt/funny/strike_cartoon_explosion.mp4", dur: 2.33, w: 576, h: 328, bytes: 66753 },
  { id: "strike_big_bada_boom", kind: "strike", name: "Big Bada Boom", creator: "Alexander Askoldovich", page: "https://lottiefiles.com/free-animation/big-bada-boom-LAdJ3SfQAB", file: "assets/crt/funny/strike_big_bada_boom.mp4", dur: 3.13, w: 576, h: 328, bytes: 76733 },
  { id: "strike_bowl_strike", kind: "strike", name: "Strike", creator: "Ana Cossio", page: "https://lottiefiles.com/free-animation/strike-sa9fRYYsuL", file: "assets/crt/funny/strike_bowl_strike.mp4", dur: 3.73, w: 576, h: 328, bytes: 47248 },
  { id: "strike_star_emoji", kind: "strike", name: "Star Strike Emoji", creator: "jk kim", page: "https://lottiefiles.com/free-animation/star-strike-emoji-1eTjCWVFPo", file: "assets/crt/funny/strike_star_emoji.mp4", dur: 3.53, w: 576, h: 328, bytes: 67433 },
  { id: "strike_lmao", kind: "strike", name: "LMAO", creator: "TheSub", page: "https://lottiefiles.com/free-animation/lmao-1qkQEF63u3", file: "assets/crt/funny/strike_lmao.mp4", dur: 2.8, w: 576, h: 328, bytes: 77391 },
  { id: "double_wumpus_laugh", kind: "double", name: "Wumpus series - wumpus laugh", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-laugh-1n6dtxp8L0", file: "assets/crt/funny/double_wumpus_laugh.mp4", dur: 3.0, w: 576, h: 328, bytes: 112294 },
  { id: "double_dance_cat", kind: "double", name: "Dance cat", creator: "Alice", page: "https://lottiefiles.com/free-animation/dance-cat-5wfbtgfSi0", file: "assets/crt/funny/double_dance_cat.mp4", dur: 3.2, w: 576, h: 328, bytes: 123194 },
  { id: "double_bear_dancing", kind: "double", name: "Cute bear dancing", creator: "Abdul Latif", page: "https://lottiefiles.com/free-animation/cute-bear-dancing-AfMGeP3e3h", file: "assets/crt/funny/double_bear_dancing.mp4", dur: 3.2, w: 576, h: 328, bytes: 113419 },
  { id: "double_fiery_lolo", kind: "double", name: "Fiery Lolo", creator: "LottieFiles", page: "https://lottiefiles.com/free-animation/fiery-lolo-vWfZlG39i2", file: "assets/crt/funny/double_fiery_lolo.mp4", dur: 2.4, w: 576, h: 328, bytes: 90670 },
  { id: "turkey_power_walk", kind: "turkey", name: "Turkey Power Walk", creator: "Brian Karungani", page: "https://lottiefiles.com/free-animation/turkey-power-walk-IvCkt0nJVL", file: "assets/crt/funny/turkey_power_walk.mp4", dur: 3.53, w: 576, h: 328, bytes: 161833 },
  { id: "turkey_jerry_walk", kind: "turkey", name: "Jerry the Speed Walking Turkey", creator: "Brian Karungani", page: "https://lottiefiles.com/free-animation/jerry-the-speed-walking-turkey-lvwx9ANnTD", file: "assets/crt/funny/turkey_jerry_walk.mp4", dur: 3.53, w: 576, h: 328, bytes: 133905 },
  { id: "turkey_cool_turkey", kind: "turkey", name: "Cool Turkey", creator: "Friends in Motion", page: "https://lottiefiles.com/free-animation/cool-turkey-G19SDeAykv", file: "assets/crt/funny/turkey_cool_turkey.mp4", dur: 3.27, w: 576, h: 328, bytes: 64221 },
  { id: "turkey_walking_turkey", kind: "turkey", name: "Walking Turkey", creator: "Bashir Ahmad", page: "https://lottiefiles.com/free-animation/walking-turkey-zAoUqmFAvr", file: "assets/crt/funny/turkey_walking_turkey.mp4", dur: 2.53, w: 576, h: 328, bytes: 86746 },
  { id: "spare_wumpus_thumbs_up", kind: "spare", name: "Wumpus series - wumpus thumbs up", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-thumbs-up-eTsYLt1NOz", file: "assets/crt/funny/spare_wumpus_thumbs_up.mp4", dur: 3.0, w: 576, h: 328, bytes: 101688 },
  { id: "spare_koala_wink", kind: "spare", name: "Koala wink", creator: "Muammar Faiq", page: "https://lottiefiles.com/free-animation/koala-wink-EOCrIrxbV9", file: "assets/crt/funny/spare_koala_wink.mp4", dur: 3.33, w: 576, h: 328, bytes: 41726 },
  { id: "spare_thumbs_up", kind: "spare", name: "Thumbs Up", creator: "Brian Karungani", page: "https://lottiefiles.com/free-animation/thumbs-up-XPyIdTyCtt", file: "assets/crt/funny/spare_thumbs_up.mp4", dur: 3.4, w: 576, h: 328, bytes: 49557 },
  { id: "spare_wink_tongue", kind: "spare", name: "Wink tongue out emoji animation", creator: "Abdul Latif", page: "https://lottiefiles.com/free-animation/wink-tongue-out-emoji-animation-9ZSNzH6Ggt", file: "assets/crt/funny/spare_wink_tongue.mp4", dur: 3.0, w: 576, h: 328, bytes: 31455 },
  { id: "spare_yesss_lolo", kind: "spare", name: "Yesss Lolo", creator: "LottieFiles", page: "https://lottiefiles.com/free-animation/yesss-lolo-Kk4hL2G1M7", file: "assets/crt/funny/spare_yesss_lolo.mp4", dur: 3.2, w: 576, h: 328, bytes: 83015 },
  { id: "open_ooo_ahh", kind: "open", name: "Ooo Ahh", creator: "Eric Kidwell", page: "https://lottiefiles.com/free-animation/ooo-ahh-JrIqPTSnan", file: "assets/crt/funny/open_ooo_ahh.mp4", dur: 2.33, w: 576, h: 328, bytes: 43792 },
  { id: "open_wumpus_thinking", kind: "open", name: "Wumpus series - wumpus thinking", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-thinking-a4ZgGabbxE", file: "assets/crt/funny/open_wumpus_thinking.mp4", dur: 3.0, w: 576, h: 328, bytes: 113230 },
  { id: "open_wumpus_nervous", kind: "open", name: "Wumpus series - wumpus nervous", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-nervous-hgKKNldJG3", file: "assets/crt/funny/open_wumpus_nervous.mp4", dur: 3.0, w: 576, h: 328, bytes: 69601 },
  { id: "open_sweat_grin", kind: "open", name: "Sweat grinning emoji animation", creator: "Abdul Latif", page: "https://lottiefiles.com/free-animation/sweat-grinning-emoji-animation-NNytm2SyF3", file: "assets/crt/funny/open_sweat_grin.mp4", dur: 2.07, w: 576, h: 328, bytes: 32475 },
  { id: "open_shrug", kind: "open", name: "Shrug", creator: "James Maloney", page: "https://lottiefiles.com/free-animation/shrug-DBamR2z6Rc", file: "assets/crt/funny/open_shrug.mp4", dur: 3.33, w: 576, h: 328, bytes: 46186 },
  { id: "open_im_fine_lolo", kind: "open", name: "I am fine!! Lolo", creator: "LottieFiles", page: "https://lottiefiles.com/free-animation/i-am-fine-lolo-mWUc56QyFZ", file: "assets/crt/funny/open_im_fine_lolo.mp4", dur: 3.2, w: 576, h: 328, bytes: 70361 },
  { id: "gutter_wumpus_frustrated", kind: "gutter", name: "Wumpus series - wumpus frustrated", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-frustrated-GCKjGd4t8C", file: "assets/crt/funny/gutter_wumpus_frustrated.mp4", dur: 3.33, w: 576, h: 328, bytes: 97915 },
  { id: "gutter_crying_lolo", kind: "gutter", name: "Crying Lolo", creator: "LottieFiles", page: "https://lottiefiles.com/free-animation/crying-lolo-jND8gYDxZr", file: "assets/crt/funny/gutter_crying_lolo.mp4", dur: 3.0, w: 576, h: 328, bytes: 64033 },
  { id: "gutter_kitten_crying", kind: "gutter", name: "Kitten_Crying", creator: "Nastinator", page: "https://lottiefiles.com/free-animation/kitten-crying-EaUFlQutH9", file: "assets/crt/funny/gutter_kitten_crying.mp4", dur: 2.73, w: 576, h: 328, bytes: 30453 },
  { id: "gutter_screaming_cat", kind: "gutter", name: "screaming cat", creator: "vVah", page: "https://lottiefiles.com/free-animation/screaming-cat-9pn8ObE7IF", file: "assets/crt/funny/gutter_screaming_cat.mp4", dur: 2.73, w: 576, h: 328, bytes: 112257 },
  { id: "gutter_facepalm", kind: "gutter", name: "Facepalm", creator: "jem jem", page: "https://lottiefiles.com/free-animation/facepalm-xECvuEj6Pi", file: "assets/crt/funny/gutter_facepalm.mp4", dur: 3.0, w: 576, h: 328, bytes: 78458 },
  { id: "split_wumpus_surprised", kind: "split", name: "Wumpus series - wumpus surprised", creator: "Mutasim Ifaz", page: "https://lottiefiles.com/free-animation/wumpus-series-wumpus-surprised-MqxmveOAAX", file: "assets/crt/funny/split_wumpus_surprised.mp4", dur: 3.0, w: 576, h: 328, bytes: 72649 },
  { id: "split_spits_coffee", kind: "split", name: "Spits Coffee", creator: "jem jem", page: "https://lottiefiles.com/free-animation/spits-coffee-d4Er6UzaHu", file: "assets/crt/funny/split_spits_coffee.mp4", dur: 2.33, w: 576, h: 328, bytes: 83001 },
  { id: "split_what", kind: "split", name: "What?", creator: "Orenji Studio", page: "https://lottiefiles.com/free-animation/what-nQLR8Zpg8j", file: "assets/crt/funny/split_what.mp4", dur: 2.93, w: 576, h: 328, bytes: 119801 },
  { id: "split_dizzy_emoji", kind: "split", name: "Dizzy 3D Emoji", creator: "Permadi Creative", page: "https://lottiefiles.com/free-animation/dizzy-3d-emoji-uRSzIWqsYJ", file: "assets/crt/funny/split_dizzy_emoji.mp4", dur: 3.2, w: 576, h: 328, bytes: 64427 },
  { id: "split_shocked_lolo", kind: "split", name: "Shocked Lolo", creator: "LottieFiles", page: "https://lottiefiles.com/free-animation/shocked-lolo-9wTai5YwBk", file: "assets/crt/funny/split_shocked_lolo.mp4", dur: 2.2, w: 576, h: 328, bytes: 79538 },
];

export const FUNNY_BY_ID = Object.fromEntries(FUNNY_CLIPS.map((c) => [c.id, c]));

/** Outcome kind → ordered clip ids (random pool, one is picked per roll). */
export const FUNNY_POOLS = {
  strike: ['strike_wumpus_cheers', 'strike_cartoon_explosion', 'strike_big_bada_boom', 'strike_bowl_strike', 'strike_star_emoji', 'strike_lmao'],
  double: ['double_wumpus_laugh', 'double_dance_cat', 'double_bear_dancing', 'double_fiery_lolo'],
  turkey: ['turkey_power_walk', 'turkey_jerry_walk', 'turkey_cool_turkey', 'turkey_walking_turkey'],
  spare: ['spare_wumpus_thumbs_up', 'spare_koala_wink', 'spare_thumbs_up', 'spare_wink_tongue', 'spare_yesss_lolo'],
  open: ['open_ooo_ahh', 'open_wumpus_thinking', 'open_wumpus_nervous', 'open_sweat_grin', 'open_shrug', 'open_im_fine_lolo'],
  gutter: ['gutter_wumpus_frustrated', 'gutter_crying_lolo', 'gutter_kitten_crying', 'gutter_screaming_cat', 'gutter_facepalm'],
  split: ['split_wumpus_surprised', 'split_spits_coffee', 'split_what', 'split_dizzy_emoji', 'split_shocked_lolo'],
};

/** Clip objects of one pool (unknown kind → []). */
export function funnyPool(kind) {
  const ids = FUNNY_POOLS[kind] || [];
  return ids.map((id) => FUNNY_BY_ID[id]).filter(Boolean);
}

/** Total clips per pool — handy for tests and the admin/debug panel. */
export function funnyPoolSizes() {
  const out = {};
  for (const k of FUNNY_KINDS) out[k] = (FUNNY_POOLS[k] || []).length;
  return out;
}

/**
 * Pick one random clip from the pool for this outcome.
 *  · `lastId` (the clip that played on the previous roll) is filtered out first, so two identical
 *    outcomes in a row never show the same clip twice — unless the pool has only one entry.
 *  · `rand` is injectable (defaults to Math.random) so unit tests are deterministic.
 */
export function pickFunnyClip(kind, lastId = null, rand = Math.random) {
  const pool = funnyPool(kind);
  if (!pool.length) return null;
  let cand = pool;
  if (pool.length > 1 && lastId) {
    const filtered = pool.filter((c) => c.id !== lastId);
    if (filtered.length) cand = filtered;
  }
  const r = Number(rand());
  const i = Math.max(0, Math.min(cand.length - 1, Math.floor((Number.isFinite(r) ? r : 0) * cand.length)));
  return cand[i];
}

/** Stateful picker used by the bowling scene: remembers the previous clip id. */
export class FunnyPicker {
  constructor(rand = Math.random) { this.rand = rand; this.lastId = null; this.history = []; }
  next(kind) {
    const clip = pickFunnyClip(kind, this.lastId, this.rand);
    if (clip) {
      this.lastId = clip.id;
      this.history.push(clip.id);
      if (this.history.length > 64) this.history.shift();
    }
    return clip;
  }
  reset() { this.lastId = null; this.history = []; }
}
