// 本物の web-push（VAPID 署名 + aes128gcm 暗号化）で送った通知を、
// テスト内の偽の push サービス（自己署名の HTTPS）で受け取り、ブラウザと同じ手順で復号して確かめる。
// openssl コマンドがない環境ではスキップする。
import { execFileSync } from 'node:child_process';
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, Agent, type Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateVAPIDKeys } from 'web-push';
import { WebPushGateway } from '../src/services/push';

const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version']);
    return true;
  } catch {
    return false;
  }
})();

const b64url = (b: Buffer) => b.toString('base64url');

interface Received {
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

let server: Server;
let port = 0;
let agent: Agent;
const received: Received[] = [];
let respondStatus = 201;

beforeAll(async () => {
  if (!hasOpenssl) return;
  const dir = mkdtempSync(join(tmpdir(), 'fake-push-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ], { stdio: 'ignore' });
  const key = readFileSync(join(dir, 'key.pem'));
  const cert = readFileSync(join(dir, 'cert.pem'));
  agent = new Agent({ ca: cert });
  server = createServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(respondStatus).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as { port: number }).port;
});

afterAll(() => {
  server?.close();
});

/** RFC 8291（Web Push の暗号化）でブラウザ側がやる復号 */
function decrypt(body: Buffer, uaEcdh: ReturnType<typeof createECDH>, authSecret: Buffer): string {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const ecdhSecret = uaEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  // 末尾のパディング（0x02 のあとに 0x00 が続く）を外す
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2);
  return plain.subarray(0, end).toString('utf8');
}

/** VAPID の JWT（ES256）を公開鍵で検証し、中身を返す */
function verifyVapid(authorization: string, publicKey: string) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(authorization);
  expect(m).not.toBeNull();
  const [, jwt, k] = m!;
  expect(k).toBe(publicKey);
  const [h, p, sig] = jwt.split('.');
  const raw = Buffer.from(publicKey, 'base64url');
  const key = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33, 65)) },
    format: 'jwk',
  });
  const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
  expect(ok).toBe(true);
  return JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as { aud: string; exp: number; sub: string };
}

describe.skipIf(!hasOpenssl)('Web Push の暗号化と VAPID 署名', () => {
  it('送った通知を、購読側の鍵で復号できる', async () => {
    const vapid = { ...generateVAPIDKeys(), subject: 'mailto:test@example.com' };
    const gateway = new WebPushGateway(vapid, agent);
    // ブラウザが作る購読の鍵（P-256 の鍵ペアと 16 バイトの auth）
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = {
      endpoint: `https://localhost:${port}/push/abc`,
      keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(auth) },
    };
    const payload = { title: '次は新宿で乗り換えです', body: '中央線快速（高尾方面） 12番線へ。', url: '/trip/t1', kind: 'transfer_before' as const, tag: 't1:transfer:新宿' };

    const r = await gateway.send(sub, payload);
    expect(r).toEqual({ ok: true });
    const got = received.at(-1)!;
    expect(got.headers['content-encoding']).toBe('aes128gcm');
    expect(got.headers.ttl).toBe('300');
    expect(got.headers.urgency).toBe('high');
    const claims = verifyVapid(String(got.headers.authorization), vapid.publicKey);
    expect(claims.aud).toBe(`https://localhost:${port}`);
    expect(claims.sub).toBe('mailto:test@example.com');
    expect(JSON.parse(decrypt(got.body, ua, auth))).toEqual(payload);
  });

  it('push サービスが 410 を返したら「購読が無効」として扱う', async () => {
    respondStatus = 410;
    const gateway = new WebPushGateway({ ...generateVAPIDKeys(), subject: 'mailto:test@example.com' }, agent);
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const r = await gateway.send(
      { endpoint: `https://localhost:${port}/push/gone`, keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(randomBytes(16)) } },
      { title: 't', body: '', url: '/', kind: 'test' },
    );
    respondStatus = 201;
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.gone).toBe(true);
  });
});
