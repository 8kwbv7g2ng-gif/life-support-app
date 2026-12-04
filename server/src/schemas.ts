// リクエストの検証（zod）
import { z } from 'zod';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM で指定してください');

const leg = z.object({
  line: z.string().min(1),
  direction: z.string(),
  from: z.string().min(1),
  to: z.string().min(1),
  dep: hhmm,
  arr: hhmm,
  platform: z.string().optional(),
  // 途中駅の到着時刻は補正に必須（詳細設計 5章 #1）。データがない区間は空配列
  stops: z.array(z.object({ station: z.string().min(1), arr: hhmm })),
});

export const routeOptionSchema = z
  .object({
    id: z.string().optional().default(''),
    legs: z.array(leg).min(1),
    transfers: z.array(z.object({ station: z.string().min(1), arr: hhmm, dep: hhmm, walkMin: z.number().int().min(0).optional() })),
    destination: z.object({ station: z.string().min(1), exitHint: z.string().optional() }),
    dep: hhmm,
    arr: hhmm,
    durationMin: z.number().int().min(0).optional().default(0),
    transferCount: z.number().int().min(0).optional().default(0),
    fareYen: z.number().int().optional(),
  })
  .refine((r) => r.transfers.length === r.legs.length - 1, { message: '乗換の数は区間の数 − 1 にしてください' });

export const registerTripSchema = z.object({
  route: routeOptionSchema,
  alightingNotify: z.boolean().optional(),
  notifyBeforeMin: z.number().int().min(1).max(5).optional(),
  replaceOverlapping: z.boolean().optional(),
});

export const feedbackSchema = z.object({
  value: z.enum(['good', 'off']),
  reason: z.enum(['too_early', 'too_late', 'not_delivered']).optional(),
});

export const dayOffSchema = z.object({ scope: z.enum(['all', 'lunch_only']).nullable() });

export const subscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
});

export const testPushSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().max(1000).default(''),
  url: z.string().startsWith('/').default('/settings/templates'),
  kind: z.enum(['transfer_before', 'alight_before', 'delay_missed', 'delay_late', 'lunch', 'lunch_continue', 'test']).default('test'),
  actions: z.array(z.string()).default([]),
});

export const correctionSchema = z.object({
  /** 時刻表上の予定位置との差（分）。早着はマイナスもありうるが、予約は早めない */
  delayMin: z.number().int().min(-30).max(240),
  /** 位置で補正したか（false = 運行情報だけから推定） */
  byLocation: z.boolean().default(true),
  /** 推定区間（表示用。座標は受け取らない） */
  section: z.string().max(100).optional(),
});

export const heartbeatSchema = z.object({
  location: z.enum(['always', 'while_using', 'denied', 'unknown']),
  calendar: z.enum(['granted', 'denied', 'unknown']),
});

const weekday = z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

export const settingsPatchSchema = z
  .object({
    homeArea: z.string(), // 必須かどうかは画面（S0）で確かめる。入力途中の空文字も保存できるようにする
    workArea: z.string(),
    quietHours: z.object({ start: hhmm, end: hhmm }).partial(),
    dailyCapPriority23: z.number().int().min(0).max(50),
    notifyBeforeMin: z.number().int().min(1).max(5),
    alightingNotify: z.boolean(),
    walkSpeed: z.enum(['slow', 'normal', 'fast']),
    delayCriterion: z.enum(['missed_or_5min', 'missed_only']),
    includeInfo: z.object({ platform: z.boolean(), transferWalk: z.boolean(), exit: z.boolean() }).partial(),
    tripOverrideQuietAndCap: z.boolean(),
    lunch: z
      .object({
        windowStart: hhmm,
        windowEnd: hhmm,
        budgetMaxYen: z.number().int().min(0),
        weekdays: z.array(weekday),
        favoriteGenres: z.array(z.string()).max(5),
        excludeKeywords: z.array(z.string()),
        walkMaxMin: z.number().int().min(1).max(30),
        walkMaxMinRain: z.number().int().min(1).max(30),
        noRepeatDays: z.number().int().min(0).max(60),
        mealMin: z.number().int().min(5).max(120),
        frequency: z.enum(['daily', 'twice_weekly', 'off']),
        lunchEventWords: z.array(z.string()),
      })
      .partial(),
    voiceMethod: z.string(),
    retentionDays: z.number().int().min(1).max(3650),
  })
  .partial()
  .strict();

// ---------- お昼の提案 ----------

const calendarBlock = z
  .object({
    start: hhmm.optional(),
    end: hhmm.optional(),
    title: z.string().max(200).optional(),
    place: z.string().max(200).optional(),
    allDay: z.boolean().optional(),
  })
  .strict()
  .refine((e) => e.allDay || (e.start && e.end), { message: '終日でない予定には start と end が必要です' });

/**
 * 相方エージェントからのお昼の状況。座標は受け取らない（strict なので lat/lng などを送ると 400）。
 * - calendar：カレンダーの読み取り許可。events は今日の予定（空き状況の計算に使う）
 * - stay：滞在状態。settled = 直近30分の移動が300m以内
 * - homeDistance：自宅からの距離区分。near = 500m 未満、away = 500m 以上
 */
export const lunchReportSchema = z
  .object({
    calendar: z.enum(['granted', 'denied', 'unknown']),
    events: z.array(calendarBlock).max(50).default([]),
    stay: z.enum(['settled', 'moving', 'unknown']),
    homeDistance: z.enum(['near', 'away', 'unknown']),
    nearWork: z.boolean().optional(),
    raining: z.boolean().optional(),
    areaHint: z.string().max(100).optional(),
  })
  .strict();

export const lunchReactionSchema = z.discriminatedUnion('reaction', [
  z.object({ reaction: z.literal('chosen'), shopId: z.string().min(1) }),
  z.object({ reaction: z.literal('viewed') }),
  z.object({ reaction: z.literal('declined') }),
]);

export const lunchContinueSchema = z.object({ answer: z.enum(['continue', 'twice_weekly', 'off']) });

export const blockShopSchema = z.object({ id: z.string().min(1), name: z.string().min(1), genre: z.string().optional() });

// ---------- 52週貯金チャレンジ ----------

export const savingsStartSchema = z
  .object({
    mode: z.enum(['increment', 'decrement', 'flat']),
    baseAmount: z.number().int().min(1).max(10_000),
    weekday: z.number().int().min(0).max(6).default(6),
    notifyTime: hhmm.default('09:00'),
    start: z.enum(['next', 'today']).default('next'),
  })
  .strict();

/** 実施中に変えられるのは曜日と通知時刻だけ（方式・基本額は記録がぶれるので変えない） */
export const savingsUpdateSchema = z
  .object({
    weekday: z.number().int().min(0).max(6).optional(),
    notifyTime: hhmm.optional(),
  })
  .strict();

/** none = 記録の取り消し */
export const savingsEntrySchema = z.object({ status: z.enum(['done', 'skipped', 'none']) }).strict();

// ---------- 貯金キャラ（ゲーム層） ----------

export const petRenameSchema = z.object({ name: z.string().trim().min(1).max(12) }).strict();
export const petEquipSchema = z.object({ equipped: z.boolean() }).strict();
