// 設定の初期値。ユーザーが決めた値は docs/settings.json から読み込み、
// settings.json にない項目は詳細設計 1章の初期値を使う。
import raw from '../../../docs/settings.json';
import type { AppSettings, Weekday } from '../domain/types';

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

export const settingsJson = raw as SettingsJson;
export const DEFAULT_SETTINGS: AppSettings = settingsFromJson(settingsJson);

export const GENRE_CHOICES = ['そば・うどん', '定食', 'ラーメン', 'カレー', '中華', 'カフェ', '寿司', 'パスタ', '丼'];
