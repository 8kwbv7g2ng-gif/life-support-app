// 相方エージェントの「遅れの補正報告」を手で送る（動作確認用）。
//   npm run agent:correct -w server -- <tripId> <delayMin>
//   npm run agent:correct -w server -- --active     # 見張り中の移動を表示
const base = process.env.API_BASE ?? `http://localhost:${process.env.PORT ?? 8787}`;
const token = process.env.AGENT_API_TOKEN;
if (!token) {
  console.error('AGENT_API_TOKEN を設定してください（server/.env）');
  process.exit(1);
}
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const [tripId, delay] = process.argv.slice(2);

if (!tripId || tripId === '--active') {
  const r = await fetch(`${base}/api/agent/trips/active`, { headers });
  console.log(JSON.stringify(await r.json(), null, 2));
} else {
  const r = await fetch(`${base}/api/agent/trips/${encodeURIComponent(tripId)}/correction`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ delayMin: Number(delay ?? 0), byLocation: true }),
  });
  const j = (await r.json()) as Record<string, unknown>;
  delete j.view;
  console.log(r.status, JSON.stringify(j, null, 2));
}

export {};
