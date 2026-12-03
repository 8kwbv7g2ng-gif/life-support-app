// docs/settings.json（ユーザーが決めた初期設定）を AppSettings に変換する。
// settings.json にない項目は詳細設計 1章の初期値を使う。Web とサーバーで共有する。
import type { AppSettings, Weekday } from './types';

export interface SettingsJson {
  home_area: string;
  location_sharing?: string;
  lunch: {
    budget_max_yen: number;
    favorite_genres: string[];
    weekdays: string[];
    window_end: string;
    window_start: string;
  };
  notifications: {
    daily_cap_priority_2_3: number;
    quiet_hours: string; // "22:30-07:00"
    trip_notifications_override_quiet_and_cap: boolean;
    voice_method: string;
  };
  transfer: { alighting_notify: boolean; notify_before_min: number };
}

export function settingsFromJson(json: SettingsJson): AppSettings {
  const [qStart, qEnd] = json.notifications.quiet_hours.split('-');
  return {
    homeArea: json.home_area,
    workArea: '',
    quietHours: { start: qStart, end: qEnd },
    dailyCapPriority23: json.notifications.daily_cap_priority_2_3,
    notifyBeforeMin: json.transfer.notify_before_min,
    alightingNotify: json.transfer.alighting_notify,
    walkSpeed: 'normal',
    delayCriterion: 'missed_or_5min',
    includeInfo: { platform: true, transferWalk: true, exit: true },
    tripOverrideQuietAndCap: json.notifications.trip_notifications_override_quiet_and_cap,
    lunch: {
      windowStart: json.lunch.window_start,
      windowEnd: json.lunch.window_end,
      budgetMaxYen: json.lunch.budget_max_yen,
      weekdays: json.lunch.weekdays as Weekday[],
      favoriteGenres: [...json.lunch.favorite_genres],
      excludeKeywords: [],
      walkMaxMin: 10,
      walkMaxMinRain: 5,
      noRepeatDays: 7,
      mealMin: 40,
      frequency: 'daily',
      lunchEventWords: ['ランチ', '昼食', '会食', 'ご飯'],
    },
    voiceMethod: json.notifications.voice_method,
    retentionDays: 90,
  };
}

/** 設定の部分更新（ネストした lunch / quietHours / includeInfo も部分的に上書きできる） */
export function mergeSettings(base: AppSettings, patch: DeepPartial<AppSettings>): AppSettings {
  return {
    ...base,
    ...(patch as Partial<AppSettings>),
    quietHours: { ...base.quietHours, ...(patch.quietHours ?? {}) },
    includeInfo: { ...base.includeInfo, ...(patch.includeInfo ?? {}) },
    lunch: { ...base.lunch, ...(patch.lunch as Partial<AppSettings['lunch']> | undefined ?? {}) },
  };
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
