// 設定の初期値。ユーザーが決めた値は docs/settings.json から読み込み、
// settings.json にない項目は詳細設計 1章の初期値を使う（変換は共有パッケージ）。
// サーバー接続時は、サーバーに保存された設定が優先される。
import raw from '../../../docs/settings.json';
import { settingsFromJson, type AppSettings, type SettingsJson } from '@life-support/shared';

export const settingsJson = raw as SettingsJson;
export const DEFAULT_SETTINGS: AppSettings = settingsFromJson(settingsJson);

export const GENRE_CHOICES = ['そば・うどん', '定食', 'ラーメン', 'カレー', '中華', 'カフェ', '寿司', 'パスタ', '丼'];
