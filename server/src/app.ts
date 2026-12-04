// HTTP API（Hono）。Web アプリ向けと相方エージェント向けで、別々のトークンを使う
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { z, ZodError } from 'zod';
import type pg from 'pg';
import { timingSafeEqual } from 'node:crypto';
import type { DeepPartial, AppSettings } from '@life-support/shared';
import { HttpError } from './errors';
import * as repo from './repo';
import * as s from './schemas';
import type { NotificationService } from './services/notifications';
import type { TripService } from './services/trips';
import type { LunchService } from './services/lunch';
import type { SavingsService } from './services/savings';
import type { RouteSearchProvider } from './services/external';

export interface AppDeps {
  pool: pg.Pool;
  trips: TripService;
  lunch: LunchService;
  savings: SavingsService;
  notifications: NotificationService;
  routes: RouteSearchProvider;
  webToken: string;
  agentToken: string;
  vapidPublicKey: string | null;
  corsOrigin?: string;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function bearer(token: string, who: string): MiddlewareHandler {
  return async (c, next) => {
    const h = c.req.header('authorization') ?? '';
    const m = /^Bearer (.+)$/.exec(h);
    if (!m) throw new HttpError(401, 'unauthorized', 'Authorization: Bearer <token> が必要です');
    if (!safeEqual(m[1], token)) throw new HttpError(403, 'forbidden', `${who} 用のトークンではありません`);
    await next();
  };
}

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'JSON の本文が必要です');
  }
  return schema.parse(raw);
}

export function createApp(d: AppDeps) {
  const app = new Hono();

  if (d.corsOrigin) app.use('/api/*', cors({ origin: d.corsOrigin, allowHeaders: ['Authorization', 'Content-Type'] }));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message, details: err.details }, err.status);
    if (err instanceof ZodError) return c.json({ error: 'invalid_request', message: '入力が正しくありません', details: err.issues }, 400);
    console.error(err);
    return c.json({ error: 'internal', message: 'サーバーでエラーが起きました' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found', message: 'ありません' }, 404));

  // ---------- 認証なし ----------
  app.get('/api/health', async (c) => {
    await d.pool.query('SELECT 1');
    return c.json({ ok: true });
  });
  // 公開鍵は秘密ではない（購読時にブラウザへ渡す）
  app.get('/api/push/vapid-public-key', (c) => {
    if (!d.vapidPublicKey) throw new HttpError(503, 'push_disabled', 'VAPID 鍵が設定されていません');
    return c.json({ publicKey: d.vapidPublicKey });
  });

  // ---------- Web アプリ向け ----------
  const web = new Hono();
  web.use('*', bearer(d.webToken, 'Web アプリ'));

  web.get('/settings', async (c) => c.json(await d.trips.getSettings()));
  web.put('/settings', async (c) => {
    const patch = await body(c, s.settingsPatchSchema);
    return c.json(await d.trips.updateSettings(patch as DeepPartial<AppSettings>));
  });

  web.post('/push/subscriptions', async (c) => {
    const sub = await body(c, s.subscriptionSchema);
    await repo.upsertSubscription(d.pool, sub, c.req.header('user-agent'));
    return c.json({ ok: true }, 201);
  });
  web.delete('/push/subscriptions', async (c) => {
    const { endpoint } = await body(c, z.object({ endpoint: z.string().url() }));
    await repo.deleteSubscription(d.pool, endpoint);
    return c.json({ ok: true });
  });
  web.post('/push/test', async (c) => {
    const t = await body(c, s.testPushSchema);
    return c.json(await d.notifications.sendTest(t));
  });

  web.get('/routes/search', async (c) => {
    if (!d.routes.configured) throw new HttpError(501, 'not_configured', '経路検索APIは未接続です（Web はモックの経路検索を使ってください）');
    const q = c.req.query();
    return c.json(await d.routes.search({ from: q.from, to: q.to, mode: 'now', walkSpeed: 'normal' }));
  });

  web.post('/trips', async (c) => {
    const req = await body(c, s.registerTripSchema);
    return c.json(await d.trips.register(req.route, req), 201);
  });
  web.get('/trips/today', async (c) => c.json({ trips: await d.trips.today() }));
  web.get('/trips/:id', async (c) => c.json(await d.trips.view(c.req.param('id'))));
  web.post('/trips/:id/stop', async (c) => c.json(await d.trips.stop(c.req.param('id'))));
  web.post('/trips/:id/feedback', async (c) => {
    const fb = await body(c, s.feedbackSchema);
    return c.json(await d.trips.feedback(c.req.param('id'), fb));
  });

  web.get('/day-off', async (c) => c.json({ dayOff: await d.trips.getDayOff() }));
  web.put('/day-off', async (c) => {
    const { scope } = await body(c, s.dayOffSchema);
    return c.json({ dayOff: await d.trips.setDayOff(scope, 'web') });
  });

  web.get('/today', async (c) => c.json(await d.trips.summary()));
  web.get('/history', async (c) => {
    const days = z.coerce.number().int().min(1).max(365).default(14).parse(c.req.query('days'));
    const [trips, lunch] = await Promise.all([d.trips.history(days), d.lunch.history(days)]);
    return c.json({ ...trips, ...lunch });
  });
  web.get('/agent-status', async (c) => c.json(await d.trips.agentStatus()));

  // お昼の提案（詳細設計 3章）
  web.get('/lunch/today', async (c) => c.json(await d.lunch.today()));
  web.post('/lunch/reaction', async (c) => {
    const r = await body(c, s.lunchReactionSchema);
    return c.json(await d.lunch.react(r.reaction, 'shopId' in r ? r.shopId : undefined));
  });
  web.post('/lunch/continue', async (c) => c.json(await d.lunch.answerContinue((await body(c, s.lunchContinueSchema)).answer)));
  web.post('/lunch/search', async (c) => c.json(await d.lunch.manualSearch()));
  web.get('/lunch/blocked-shops', async (c) => c.json({ shops: await d.lunch.blocked() }));
  web.post('/lunch/blocked-shops', async (c) => c.json({ shops: await d.lunch.block(await body(c, s.blockShopSchema)) }, 201));
  web.delete('/lunch/blocked-shops/:id', async (c) => c.json({ shops: await d.lunch.unblock(c.req.param('id')) }));

  // 52週貯金チャレンジ（docs/savings-challenge-design.md 5章）
  web.get('/savings/current', async (c) => c.json(await d.savings.current()));
  web.post('/savings/challenges', async (c) => c.json(await d.savings.start(await body(c, s.savingsStartSchema)), 201));
  web.patch('/savings/challenges/:id', async (c) =>
    c.json(await d.savings.update(c.req.param('id'), await body(c, s.savingsUpdateSchema))));
  web.post('/savings/challenges/:id/abandon', async (c) => c.json(await d.savings.end(c.req.param('id'), 'abandoned')));
  web.post('/savings/challenges/:id/complete', async (c) => c.json(await d.savings.end(c.req.param('id'), 'completed')));
  web.post('/savings/challenges/:id/reset', async (c) => c.json(await d.savings.reset(c.req.param('id'))));
  web.put('/savings/entries/:weekNo', async (c) => {
    const weekNo = z.coerce.number().int().min(1).max(52).parse(c.req.param('weekNo'));
    const { status } = await body(c, s.savingsEntrySchema);
    return c.json(await d.savings.record(weekNo, status));
  });

  // 貯金キャラ（docs/savings-game-layer-design.md 11章）
  web.post('/savings/pet/pat', async (c) => c.json(await d.savings.pat()));
  web.patch('/savings/pet', async (c) => c.json(await d.savings.rename((await body(c, s.petRenameSchema)).name)));
  web.post('/savings/pet/items/:itemId/buy', async (c) => c.json(await d.savings.buy(c.req.param('itemId')), 201));
  web.put('/savings/pet/items/:itemId', async (c) =>
    c.json(await d.savings.equip(c.req.param('itemId'), (await body(c, s.petEquipSchema)).equipped)));
  web.get('/savings/zukan', async (c) => c.json(await d.savings.zukan()));

  // ---------- 相方エージェント向け ----------
  const agent = new Hono();
  agent.use('*', bearer(d.agentToken, '相方エージェント'));
  agent.post('/heartbeat', async (c) => c.json(await d.trips.heartbeat(await body(c, s.heartbeatSchema))));
  agent.get('/trips/active', async (c) => c.json({ trips: await d.trips.active() }));
  agent.post('/trips/:id/correction', async (c) => {
    const r = await body(c, s.correctionSchema);
    return c.json(await d.trips.correct(c.req.param('id'), r.delayMin, r.byLocation));
  });
  // 話しかけ（「今日は通知いらない」）からのお休み。範囲が分からなければ「全部」（4-3）
  agent.put('/day-off', async (c) => {
    const { scope } = await body(c, s.dayOffSchema);
    return c.json({ dayOff: await d.trips.setDayOff(scope, 'agent') });
  });

  // お昼の状況（カレンダーの予定・滞在状態・自宅からの距離区分）。座標は受け取らない
  agent.post('/lunch/context', async (c) => c.json(await d.lunch.report(await body(c, s.lunchReportSchema))));
  agent.get('/lunch/today', async (c) => c.json(await d.lunch.today()));

  app.route('/api/agent', agent);
  app.route('/api', web);
  return app;
}
