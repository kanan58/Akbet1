// Static metadata for the game tiles. Art lives in /public/images/games/<id>.webp (~5 KB each, 2G/EDGE friendly).
// Games without art (tank, poker) fall back to their emoji on a toned gradient.
export type GameCat = "crash" | "cards" | "luck" | "instant";
export type GameBadge = "hot" | "new" | "popular";

export const GAME_META: Record<string, { emoji: string; tone: string; cat: GameCat; art?: boolean; badge?: GameBadge }> = {
  "multi-hot-5": { emoji: "🔥", tone: "gold", cat: "instant", art: true, badge: "hot" },
  dice: { emoji: "🎲", tone: "cyan", cat: "luck", art: true },
  coinflip: { emoji: "🪙", tone: "gold", cat: "luck", art: true, badge: "popular" },
  wheel: { emoji: "🎡", tone: "violet", cat: "luck", art: true },
  plinko: { emoji: "🔵", tone: "cyan", cat: "luck", art: true, badge: "popular" },
  crash: { emoji: "🚀", tone: "emerald", cat: "crash", art: true, badge: "hot" },
  mines: { emoji: "💣", tone: "emerald", cat: "instant", art: true },
  limbo: { emoji: "📈", tone: "cyan", cat: "crash", art: true },
  hilo: { emoji: "🃏", tone: "emerald", cat: "cards", art: true },
  rps: { emoji: "✊", tone: "coral", cat: "luck", art: true },
  keno: { emoji: "🎱", tone: "cyan", cat: "instant", art: true },
  scratch: { emoji: "🎟️", tone: "violet", cat: "instant", art: true, badge: "new" },
  tank: { emoji: "🛡️", tone: "emerald", cat: "crash" },
  three_card_poker: { emoji: "♠️", tone: "violet", cat: "cards" },
  pai_gow_poker: { emoji: "🎴", tone: "coral", cat: "cards" },
};

export const CATS: Array<"all" | GameCat> = ["all", "crash", "cards", "luck", "instant"];

type Lbl = Record<string, string>;
const TEXT: Record<string, Lbl> = {
  en: { all: "All", crash: "Crash", cards: "Cards", luck: "Dice & Luck", instant: "Instant Win", hot: "HOT", new: "NEW", popular: "POPULAR", play: "PLAY", favs: "Favorites", addFav: "Add to favorites", rmFav: "Remove from favorites" },
  am: { all: "ሁሉም", crash: "ክራሽ", cards: "ካርዶች", luck: "ዳይስ እና ዕድል", instant: "ፈጣን ድል", hot: "ትኩስ", new: "አዲስ", popular: "ተወዳጅ", play: "ተጫወት", favs: "ተወዳጆች", addFav: "ወደ ተወዳጆች ጨምር", rmFav: "ከተወዳጆች አስወግድ" },
  om: { all: "Hunda", crash: "Crash", cards: "Kaardii", luck: "Dice fi Carraa", instant: "Mo'icha Battalumatti", hot: "Hoo'aa", new: "Haaraa", popular: "Beekamaa", play: "Taphadhu", favs: "Filatamoo", addFav: "Filatamootti dabali", rmFav: "Filatamoo irraa baasi" },
};
export const gt = (lang: string): Lbl => TEXT[lang] ?? TEXT.en;
