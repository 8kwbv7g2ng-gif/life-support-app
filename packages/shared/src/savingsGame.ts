// 貯金キャラ育成ゲームのゲーム層（docs/savings-game-layer-design.md）。純粋関数のみ。
// ゲームの状態は、できるだけ貯金の記録から計算で出す（ステージ・分岐・なかよし度・獲得ポイント）。
// 保存するのは名前・なでた回数・買ったアイテムだけ。
import {
  SAVINGS_WEEKS,
  addDays,
  amountForWeek,
  savingsDateForWeek,
  summarize,
  type SavingsChallenge,
  type SavingsEntry,
  type SavingsMilestone,
  type SavingsMode,
  type SavingsSummary,
} from './savings';
import { DAY_BOUNDARY_HOUR } from './time';

export const PET_DEFAULT_NAME = 'こがねまる';
export const PET_NAME_MAX = 12;

// ---------- ステージ・分岐 ----------

export type PetStage = 0 | 1 | 2 | 3 | 4 | 5;
export type PetForm = 'express' | 'safe' | 'round' | 'legend';

export const STAGE_LABEL: Record<PetStage, string> = {
  0: 'たまご',
  1: 'あかちゃん',
  2: 'こども',
  3: 'わかもの',
  4: 'おとな',
  5: '最終形態',
};

export const FORM_LABEL: Record<PetForm, string> = {
  express: '特急フォーム',
  safe: '金庫フォーム',
  round: 'まんまるフォーム',
  legend: 'レジェンドフォーム',
};

export const FORM_HINT: Record<PetForm, string> = {
  express: '増加型で卒業',
  safe: '減少型で卒業',
  round: '均一型で卒業',
  legend: '52週すべて「済」で卒業',
};

export const PET_FORMS: PetForm[] = ['express', 'safe', 'round', 'legend'];

/** 進化に必要な進捗（%）。ステージ 2〜4 */
const STAGE_PERCENT: Partial<Record<PetStage, SavingsMilestone>> = { 2: 25, 3: 50, 4: 75 };

/** 成長ステージ（設計 2-1）。最終形態は「第52週を記録した（完走）」 */
export function stageOf(summary: Pick<SavingsSummary, 'doneWeeks' | 'milestones' | 'finalWeekRecorded'>): PetStage {
  if (summary.finalWeekRecorded) return 5;
  if (summary.milestones.includes(75)) return 4;
  if (summary.milestones.includes(50)) return 3;
  if (summary.milestones.includes(25)) return 2;
  if (summary.doneWeeks > 0) return 1;
  return 0;
}

/** 次の進化（最終形態なら null） */
export function nextStage(summary: Pick<SavingsSummary, 'doneWeeks' | 'milestones' | 'finalWeekRecorded'>):
  | { stage: PetStage; label: string; condition: string }
  | null {
  const s = stageOf(summary);
  if (s === 5) return null;
  const n = (s + 1) as PetStage;
  const condition = n === 1 ? 'はじめて貯金を記録する' : n === 5 ? '第52週を記録する（卒業）' : `累計が目標の${STAGE_PERCENT[n]}%に届く`;
  return { stage: n, label: STAGE_LABEL[n], condition };
}

/** 最終形態の分岐（設計 2-2）。52週すべて「済」ならレジェンド、それ以外は方式で決まる */
export function formOf(mode: SavingsMode, entries: Pick<SavingsEntry, 'weekNo' | 'status'>[]): PetForm {
  const done = new Set(entries.filter((e) => e.status === 'done').map((e) => e.weekNo));
  if (done.size === SAVINGS_WEEKS) return 'legend';
  return mode === 'increment' ? 'express' : mode === 'decrement' ? 'safe' : 'round';
}

// ---------- ごはん ----------

export interface Meal {
  id: 'senbei' | 'onigiri' | 'bento' | 'feast';
  label: string;
}

/** 金額でごはんが変わる（設計 3章） */
export function mealFor(amount: number): Meal {
  if (amount <= 300) return { id: 'senbei', label: 'こばんせんべい' };
  if (amount <= 1000) return { id: 'onigiri', label: 'コインおにぎり' };
  if (amount <= 3000) return { id: 'bento', label: '金のおべんとう' };
  return { id: 'feast', label: '黄金のごちそう' };
}

// ---------- なかよし度 ----------

/** 日時（ISO）の、日本時間・4:00区切りの日付。端末やサーバーのタイムゾーンに左右されない */
export function serviceDateJst(iso: string): string {
  return new Date(new Date(iso).getTime() + (9 - DAY_BOUNDARY_HOUR) * 3600_000).toISOString().slice(0, 10);
}

/** その週の期限（次の貯金日の前日）までに記録したか */
export function isOnTime(c: Pick<SavingsChallenge, 'startedOn'>, e: Pick<SavingsEntry, 'weekNo' | 'recordedAt'>): boolean {
  const deadline = addDays(savingsDateForWeek(c.startedOn, e.weekNo), 6);
  return serviceDateJst(e.recordedAt) <= deadline;
}

export const AFFECTION_POINTS = { onTime: 3, catchUp: 1, streak: 1, pat: 1 } as const;
export const AFFECTION_LEVELS = [0, 15, 45, 90, 150, 230, 330] as const;

/** なかよし度（設計 4章）：記録から計算する点数＋なでた回数。スキップでは減らない */
export function affectionOf(
  c: Pick<SavingsChallenge, 'startedOn'>,
  entries: Pick<SavingsEntry, 'weekNo' | 'status' | 'recordedAt'>[],
  patCount: number,
): number {
  const done = new Set(entries.filter((e) => e.status === 'done').map((e) => e.weekNo));
  let pts = patCount * AFFECTION_POINTS.pat;
  for (const e of entries) {
    if (e.status !== 'done') continue;
    pts += isOnTime(c, e) ? AFFECTION_POINTS.onTime : AFFECTION_POINTS.catchUp;
    if (done.has(e.weekNo - 1)) pts += AFFECTION_POINTS.streak;
  }
  return pts;
}

export function affectionLevel(points: number): { level: number; toNext: number | null; max: boolean } {
  let level = 1;
  for (let i = 0; i < AFFECTION_LEVELS.length; i++) if (points >= AFFECTION_LEVELS[i]) level = i + 1;
  const next = AFFECTION_LEVELS[level];
  return { level, toNext: next === undefined ? null : next - points, max: next === undefined };
}

/** 今日なでられるか（1日1回、4:00区切り） */
export function canPat(lastPattedOn: string | null | undefined, today: string): boolean {
  return !lastPattedOn || lastPattedOn < today;
}

// ---------- ごほうびポイント ----------

export const POINTS_PER_MEAL = 10;
export const POINTS_PER_WEEK_MAX_BONUS = 50;

/** 「済」の1週で増えるポイント（設計 6章） */
export function pointsForWeek(amount: number): number {
  return POINTS_PER_MEAL + Math.min(Math.floor(amount / 100), POINTS_PER_WEEK_MAX_BONUS);
}

export function pointsEarned(c: Pick<SavingsChallenge, 'mode' | 'baseAmount'>, entries: Pick<SavingsEntry, 'weekNo' | 'status'>[]): number {
  return entries
    .filter((e) => e.status === 'done')
    .reduce((sum, e) => sum + pointsForWeek(amountForWeek(c.mode, c.baseAmount, e.weekNo)), 0);
}

// ---------- アイテム ----------

export type ItemKind = 'hat' | 'accessory' | 'furniture';

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  price: number;
  /** この節目に届くと手に入れられる（限定アイテム・0P） */
  milestone?: SavingsMilestone;
}

export const ITEM_KIND_LABEL: Record<ItemKind, string> = { hat: '帽子', accessory: 'アクセサリー', furniture: '家具' };

export const SAVINGS_ITEMS: ItemDef[] = [
  { id: 'ribbon', name: 'リボン', kind: 'hat', price: 30 },
  { id: 'straw_hat', name: 'むぎわらぼうし', kind: 'hat', price: 80 },
  { id: 'crown', name: '金のかんむり', kind: 'hat', price: 0, milestone: 100 },
  { id: 'scarf', name: 'マフラー', kind: 'accessory', price: 50 },
  { id: 'glasses', name: 'まるめがね', kind: 'accessory', price: 60 },
  { id: 'bowtie', name: 'ちょうネクタイ', kind: 'accessory', price: 0, milestone: 50 },
  { id: 'cushion', name: 'ざぶとん', kind: 'furniture', price: 40 },
  { id: 'plant', name: 'かんようしょくぶつ', kind: 'furniture', price: 70 },
  { id: 'lamp', name: 'ランプ', kind: 'furniture', price: 90 },
  { id: 'bookshelf', name: '本だな', kind: 'furniture', price: 150 },
  { id: 'piggy', name: 'ぶたの貯金箱', kind: 'furniture', price: 0, milestone: 25 },
  { id: 'gold_rug', name: '金のじゅうたん', kind: 'furniture', price: 0, milestone: 75 },
];

export function itemById(id: string): ItemDef | undefined {
  return SAVINGS_ITEMS.find((i) => i.id === id);
}

export interface OwnedItem {
  itemId: string;
  price: number;
  equipped: boolean;
  acquiredAt: string;
}

export type ItemAvailability = 'owned' | 'locked' | 'short' | 'available';

/** そのアイテムを今手に入れられるか */
export function itemAvailability(
  item: ItemDef,
  ctx: { milestones: SavingsMilestone[]; owned: Pick<OwnedItem, 'itemId'>[]; balance: number },
): ItemAvailability {
  if (ctx.owned.some((o) => o.itemId === item.id)) return 'owned';
  if (item.milestone && !ctx.milestones.includes(item.milestone)) return 'locked';
  if (item.price > ctx.balance) return 'short';
  return 'available';
}

/** 着ける／外す。帽子・アクセサリーは同じ種類を1つだけ（着けると他は外れる）。家具はいくつでも置ける */
export function applyEquip(owned: OwnedItem[], itemId: string, equipped: boolean): OwnedItem[] {
  const item = itemById(itemId);
  if (!item || !owned.some((o) => o.itemId === itemId)) return owned;
  return owned.map((o) => {
    if (o.itemId === itemId) return { ...o, equipped };
    if (equipped && item.kind !== 'furniture' && itemById(o.itemId)?.kind === item.kind) return { ...o, equipped: false };
    return o;
  });
}

// ---------- キャラの状態（サーバーとモックで共通） ----------

export interface PetState {
  name: string;
  patCount: number;
  lastPattedOn: string | null;
  items: OwnedItem[];
}

export interface PetView {
  name: string;
  stage: PetStage;
  stageLabel: string;
  /** 最終形態のときのフォーム */
  form: PetForm | null;
  next: ReturnType<typeof nextStage>;
  affection: { points: number; level: number; toNext: number | null; max: boolean };
  points: { earned: number; spent: number; balance: number };
  canPat: boolean;
  patCount: number;
  items: OwnedItem[];
  equipped: { hat: string | null; accessory: string | null; furniture: string[] };
}

export function petView(c: SavingsChallenge, entries: SavingsEntry[], pet: PetState, today: string, summary?: SavingsSummary): PetView {
  const s = summary ?? summarize(c, entries, today);
  const stage = stageOf(s);
  const earned = pointsEarned(c, entries);
  const spent = pet.items.reduce((sum, i) => sum + i.price, 0);
  const affection = affectionOf(c, entries, pet.patCount);
  const on = pet.items.filter((i) => i.equipped).map((i) => itemById(i.itemId)).filter((i): i is ItemDef => !!i);
  return {
    name: pet.name,
    stage,
    stageLabel: STAGE_LABEL[stage],
    form: stage === 5 ? formOf(c.mode, entries) : null,
    next: nextStage(s),
    affection: { points: affection, ...affectionLevel(affection) },
    points: { earned, spent, balance: earned - spent },
    canPat: canPat(pet.lastPattedOn, today),
    patCount: pet.patCount,
    items: pet.items,
    equipped: {
      hat: on.find((i) => i.kind === 'hat')?.id ?? null,
      accessory: on.find((i) => i.kind === 'accessory')?.id ?? null,
      furniture: on.filter((i) => i.kind === 'furniture').map((i) => i.id),
    },
  };
}

/** 記録の前後での変化（ごはん・進化の演出に使う） */
export function recordEffects(
  c: Pick<SavingsChallenge, 'mode' | 'baseAmount'>,
  weekNo: number,
  status: 'done' | 'skipped' | 'none',
  before: SavingsSummary,
  after: SavingsSummary,
): { feed: (Meal & { amount: number; points: number }) | null; evolution: { from: PetStage; to: PetStage } | null } {
  const amount = amountForWeek(c.mode, c.baseAmount, weekNo);
  const from = stageOf(before);
  const to = stageOf(after);
  return {
    feed: status === 'done' ? { ...mealFor(amount), amount, points: pointsForWeek(amount) } : null,
    evolution: to > from ? { from, to } : null,
  };
}

// ---------- ずかん ----------

export interface AlbumEntry {
  challengeId: string;
  name: string;
  mode: SavingsMode;
  baseAmount: number;
  status: SavingsChallenge['status'];
  startedOn: string;
  endedAt?: string;
  graduated: boolean;
  form: PetForm | null;
  stage: PetStage;
  total: number;
  doneWeeks: number;
  skippedWeeks: number;
  affectionLevel: number;
}

export function albumEntry(c: SavingsChallenge, entries: SavingsEntry[], pet: Pick<PetState, 'name' | 'patCount'>): AlbumEntry {
  const s = summarize(c, entries);
  const stage = stageOf(s);
  return {
    challengeId: c.id,
    name: pet.name,
    mode: c.mode,
    baseAmount: c.baseAmount,
    status: c.status,
    startedOn: c.startedOn,
    endedAt: c.endedAt,
    graduated: s.finalWeekRecorded,
    form: stage === 5 ? formOf(c.mode, entries) : null,
    stage,
    total: s.total,
    doneWeeks: s.doneWeeks,
    skippedWeeks: s.skippedWeeks,
    affectionLevel: affectionLevel(affectionOf(c, entries, pet.patCount)).level,
  };
}

export interface Zukan {
  forms: { form: PetForm; obtained: boolean; count: number }[];
  items: { item: ItemDef; obtained: boolean }[];
  albums: AlbumEntry[];
}

/** ずかん（設計 8章）：卒業したフォーム、手に入れたアイテム（チャレンジをまたいで集計）、アルバム（新しい順） */
export function buildZukan(albums: AlbumEntry[], ownedItemIds: string[]): Zukan {
  const owned = new Set(ownedItemIds);
  return {
    forms: PET_FORMS.map((form) => {
      const count = albums.filter((a) => a.graduated && a.form === form).length;
      return { form, obtained: count > 0, count };
    }),
    items: SAVINGS_ITEMS.map((item) => ({ item, obtained: owned.has(item.id) })),
    albums: [...albums].sort((a, b) => b.startedOn.localeCompare(a.startedOn)),
  };
}
