// Plays a whole 8-player game with a TV against a running server, with every screen polling at its real
// pace, and adds up the database rows read (D1's free tier allows 5 million a day).
// Usage: npx tsx test/load.ts [http://localhost:8787]
const base = process.argv[2] ?? 'http://localhost:8787';
let rows = 0;
let requests = 0;
const byKind: Record<string, { n: number; rows: number }> = {};

const call = async (kind: string, path: string, token?: string, data?: unknown) => {
  const res = await fetch(base + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const r = Number(res.headers.get('x-db-rows-read') ?? 0);
  rows += r;
  requests++;
  (byKind[kind] ??= { n: 0, rows: 0 }).n++;
  byKind[kind].rows += r;
  const body = (await res.json()) as any;
  if (res.status >= 400) throw new Error(`${path}: ${res.status} ${JSON.stringify(body)}`);
  return body;
};

const main = async () => {
  const ps = await Promise.all([...Array(8).keys()].map((i) => call('setup', '/api/players', undefined, { nickname: `P${i}` })));
  const t = ps.map((p: any) => p.token as string);
  const room = await call('setup', '/api/rooms', t[0], { rounds: 2 });
  for (const x of t.slice(1)) await call('setup', '/api/rooms/join', x, { code: room.code });
  // What each screen last saw (its version), so polls can ask "anything new since?".
  const seen: (number | undefined)[] = Array(9).fill(undefined);
  let second = 0;
  const poll = async (i: number) => {
    const path = i < 8 ? `/api/rooms/${room.id}` : `/api/tv/${room.code}`;
    // Like the real screens: "anything new since?" every second, the whole room every 30 s (staggered).
    const v = (second + i * 3) % 30 === 0 ? undefined : seen[i];
    const query = v === undefined ? '' : i < 8 ? `?v=${v}` : `?v=${v}&room=${room.id}`;
    const r = await call(i < 8 ? 'poll' : 'tv', path + query, i < 8 ? t[i] : undefined);
    if (!r.unchanged && r.version !== undefined) seen[i] = r.version;
    return r;
  };
  /** `n` seconds pass: every phone and the TV polls once a second. */
  const tick = async (n: number) => {
    for (let s = 0; s < n; s++, second++) await Promise.all([...Array(9).keys()].map(poll));
  };
  await call('move', `/api/rooms/${room.id}/start`, t[0], {});
  for (let round = 0; round < 2; round++) {
    // Drawing: about a minute, the drawings come in over time.
    for (let i = 0; i < 8; i++) {
      await tick(6);
      await call('move', `/api/rooms/${room.id}/draw`, t[i], { round, drawing: { v: 1, s: [[0, 1, 10, 10, 500, 500]] } });
    }
    await tick(5);
    for (let step = 0; step < 8; step++) {
      const g = (await call('poll', `/api/rooms/${room.id}`, t[0])).game;
      const artist = g.drawing.artist;
      const others = [...Array(8).keys()].filter((s) => s !== artist);
      // Fake titles: about 35 s.
      for (const s of others) {
        await tick(5);
        await call('move', `/api/rooms/${room.id}/fib`, t[s], { round, step, text: `fake ${round} ${step} ${s}` });
      }
      await tick(2);
      // Votes: about 15 s.
      for (const s of others) {
        await tick(2);
        const v = await call('move', `/api/rooms/${room.id}`, t[s]);
        const option = v.game.options.findIndex((o: { mine: boolean }) => !o.mine);
        await call('move', `/api/rooms/${room.id}/vote`, t[s], { round, step, option });
      }
      // The reveal: about 40 s, then the host moves on.
      await tick(40);
      await call('move', `/api/rooms/${room.id}/next`, t[0], { round, phase: 'reveal', step });
    }
  }
  await tick(10);
  const end = await call('poll', `/api/rooms/${room.id}`, t[0]);
  console.log(`game over: ${end.status}, scores ${end.members.map((m: any) => m.score).join(' ')}`);
  console.log(`${requests} requests, ${rows.toLocaleString('en')} rows read in total`);
  for (const [k, v] of Object.entries(byKind)) console.log(`  ${k.padEnd(6)} ${String(v.n).padStart(6)} requests  ${v.rows.toLocaleString('en').padStart(10)} rows  ${(v.rows / v.n).toFixed(1).padStart(6)}/request`);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
