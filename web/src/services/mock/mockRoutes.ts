// 経路検索のモック。実際の経路APIの代わりに、決まった経路を「いまの時刻」基準で返す。
// 駅名・路線名は実在のものを使っているが、所要時間・番線・出口はダミー値。
import type { RouteSearchProvider } from '../interfaces';
import type { Leg, RouteOption, RouteQuery, Transfer } from '@life-support/shared';
import { addMin, nowHHMM, toMin } from '@life-support/shared';

interface LegTemplate {
  line: string;
  direction: string;
  platform?: string;
  /** [駅名, 始発からの分] の並び。先頭が乗車駅、末尾が降車駅 */
  seq: [string, number][];
}

interface RouteTemplate {
  legs: LegTemplate[];
  walkMin: (number | undefined)[]; // 乗換ごとの歩き時間
  exitHint?: string;
  fareYen?: number;
}

const TEMPLATES: Record<string, RouteTemplate[]> = {
  '渋谷>三鷹': [
    {
      legs: [
        { line: 'JR山手線', direction: '新宿・池袋', platform: '2', seq: [['渋谷', 0], ['原宿', 2], ['代々木', 5], ['新宿', 7]] },
        { line: 'JR中央線快速', direction: '高尾', platform: '12', seq: [['新宿', 0], ['中野', 5], ['荻窪', 11], ['吉祥寺', 18], ['三鷹', 24]] },
      ],
      walkMin: [4],
      exitHint: '南口',
      fareYen: 318,
    },
  ],
  // 遅延時の代替経路（乗換駅から再検索）用
  '新宿>三鷹': [
    {
      legs: [{ line: 'JR中央線快速', direction: '高尾', platform: '12', seq: [['新宿', 0], ['中野', 5], ['荻窪', 11], ['吉祥寺', 18], ['三鷹', 24]] }],
      walkMin: [],
      exitHint: '南口',
      fareYen: 231,
    },
  ],
  '春日部>新宿': [
    {
      legs: [
        { line: '東武アーバンパークライン', direction: '大宮', platform: '1', seq: [['春日部', 0], ['豊春', 4], ['岩槻', 9], ['七里', 14], ['大宮', 22]] },
        { line: 'JR湘南新宿ライン', direction: '新宿・大船', platform: '5', seq: [['大宮', 0], ['浦和', 6], ['赤羽', 15], ['池袋', 24], ['新宿', 30]] },
      ],
      walkMin: [6],
      exitHint: '東口',
      fareYen: 836,
    },
    {
      legs: [
        { line: '東武スカイツリーライン', direction: '浅草', platform: '3', seq: [['春日部', 0], ['せんげん台', 8], ['新越谷', 14], ['西新井', 24], ['北千住', 30]] },
        { line: 'JR常磐線', direction: '上野', seq: [['北千住', 0], ['日暮里', 6]] },
        { line: 'JR山手線', direction: '池袋・新宿', platform: '11', seq: [['日暮里', 0], ['田端', 3], ['池袋', 13], ['新宿', 20]] },
      ],
      walkMin: [5, undefined],
      exitHint: '東口',
    },
  ],
};

const STATIONS = [
  '春日部', '越谷', '新越谷', '南越谷', '北千住', '大宮', '浦和', '赤羽', '池袋', '新宿', '渋谷', '原宿',
  '代々木', '三鷹', '吉祥寺', '中野', '東京', '上野', '日暮里', '品川', '秋葉原', '岩槻',
];

function genericTemplate(from: string, to: string): RouteTemplate {
  const hub = from === '大宮' || to === '大宮' ? '池袋' : '大宮';
  return {
    legs: [
      { line: 'モック線A', direction: hub, seq: [[from, 0], ['途中駅1', 6], [hub, 14]] },
      { line: 'モック線B', direction: to, platform: '3', seq: [[hub, 0], ['途中駅2', 7], [to, 16]] },
    ],
    walkMin: [5],
    exitHint: undefined,
  };
}

function walkFactor(q: RouteQuery): number {
  return q.walkSpeed === 'slow' ? 1.5 : q.walkSpeed === 'fast' ? 0.75 : 1;
}

function materialize(t: RouteTemplate, depStart: string, q: RouteQuery, id: string): RouteOption {
  const legs: Leg[] = [];
  const transfers: Transfer[] = [];
  let cursor = depStart;
  t.legs.forEach((lt, i) => {
    const dep = cursor;
    const stops = lt.seq.slice(1, -1).map(([station, m]) => ({ station, arr: addMin(dep, m) }));
    const arr = addMin(dep, lt.seq[lt.seq.length - 1][1]);
    legs.push({
      line: lt.line,
      direction: lt.direction,
      from: lt.seq[0][0],
      to: lt.seq[lt.seq.length - 1][0],
      dep,
      arr,
      platform: lt.platform,
      stops,
    });
    if (i < t.legs.length - 1) {
      const walk = t.walkMin[i];
      const nextDep = addMin(arr, Math.ceil((walk ?? 3) * walkFactor(q)) + 2);
      transfers.push({ station: lt.seq[lt.seq.length - 1][0], arr, dep: nextDep, walkMin: walk });
      cursor = nextDep;
    }
  });
  const dep = legs[0].dep;
  const arr = legs[legs.length - 1].arr;
  return {
    id,
    legs,
    transfers,
    destination: { station: legs[legs.length - 1].to, exitHint: t.exitHint },
    dep,
    arr,
    durationMin: toMin(arr) - toMin(dep),
    transferCount: transfers.length,
    fareYen: t.fareYen,
  };
}

function baseTime(q: RouteQuery): string {
  if (q.mode === 'depart_at' && q.time) return q.time;
  if (q.mode === 'arrive_by' && q.time) return addMin(q.time, -60);
  const n = nowHHMM();
  return addMin(n, 3);
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockRoutes: RouteSearchProvider = {
  async search(q) {
    await delay(300);
    if (!q.from || !q.to || q.from === q.to) return [];
    const templates = TEMPLATES[`${q.from}>${q.to}`] ?? [genericTemplate(q.from, q.to)];
    const base = baseTime(q);
    const results: RouteOption[] = [];
    // 各テンプレートを数本ずつ（7分間隔）並べ、最大5件
    for (let k = 0; k < 3; k++) {
      templates.forEach((t, ti) => {
        results.push(materialize(t, addMin(base, k * 7 + ti * 2), q, `r_${Date.now()}_${k}_${ti}`));
      });
    }
    let list = results.sort((a, b) => toMin(a.dep) - toMin(b.dep));
    if (q.mode === 'arrive_by' && q.time) list = list.filter((r) => toMin(r.arr) <= toMin(q.time!));
    return list.slice(0, 5);
  },
  async searchAlternative(q) {
    const list = await this.search({ ...q, mode: 'depart_at', time: q.afterTime });
    return list[0] ?? null;
  },
  async suggestStations(prefix) {
    if (!prefix) return [];
    return STATIONS.filter((s) => s.startsWith(prefix)).slice(0, 6);
  },
};
