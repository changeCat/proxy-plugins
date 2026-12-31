const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const project = path.resolve(__dirname, '..');
const nativeKey = 'kgcv.native.v1';
const stateKey = 'kgcv.claim.v1';
const recordPath = '/youth/v1/activity/get_month_vip_record';
const claimPath = '/youth/v1/recharge/receive_vip_listen_song';
const salt = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
const identity = { appid: '3114', clientver: '12491', token: 'PRIVATE+TOKEN==', userid: '12345678', mid: 'PRIVATE-MID', dfid: 'PRIVATE-DFID', uuid: 'PRIVATE-UUID', srcappid: '2919' };
const dayOf = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = dayOf(new Date());
const historical = Date.now() - 48 * 3600000;
function sign(params, body = '') {
  return crypto.createHash('md5').update(salt + Object.keys(params).map(k => `${k}=${params[k]}`).sort().join('') + body + salt).digest('hex');
}
function run(file, { data = new Map(), request, response, argument, replies = [], onRequest, now } = {}) {
  const calls = [], logs = [], notices = [], waits = [];
  const clock = now === undefined ? {} : {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    setTimeout(callback, delay) { waits.push(delay); now += delay; queueMicrotask(callback); }
  };
  let done;
  const finished = new Promise(resolve => { done = resolve; });
  const http = method => (options, callback) => {
    calls.push({ method, options });
    if (onRequest) onRequest(method, options);
    const next = replies.shift();
    assert.ok(next, 'unexpected network request');
    queueMicrotask(() => callback(next.error, { status: next.httpStatus ?? 200 }, JSON.stringify(next.body)));
  };
  vm.runInNewContext(fs.readFileSync(path.join(project, file), 'utf8'), {
    ...clock, $request: request, $response: response, $argument: argument,
    $persistentStore: { read: k => data.get(k), write: (v,k) => { data.set(k,v); return true; } },
    $httpClient: { get: http('GET'), post: http('POST') },
    $notification: { post: (...v) => notices.push(v) }, console: { log: v => logs.push(v) }, $done: done,
  });
  return { data, calls, logs, notices, waits, finished };
}
function learn(data, kind = 'record', { extra = {}, body = '', status = 1, badSignature = false, person = identity, noBody = false, argument = 'true', now } = {}) {
  const params = { ...person, clienttime: '1790820000', ...(kind === 'record' ? { latest_limit: '100' } : { source_id: '90139' }), ...extra };
  params.signature = badSignature ? '0'.repeat(32) : sign(params, body);
  return run('capture.js', {
    data, argument, now,
    request: { method: kind === 'record' ? 'GET' : 'POST', headers: { 'User-Agent': 'iPhone-Test', 'Content-Type': 'application/json' },
      ...(noBody ? {} : { body }), url: 'https://gateway.kugou.com' + (kind === 'record' ? recordPath : claimPath) + '?' + new URLSearchParams(params) },
    response: { status: 200, body: JSON.stringify({ status, error_code: status === 1 ? 0 : 2006, data: {} }) },
  });
}
test('learned Web GET preserves full identity and re-signs a fresh query without claiming', async () => {
  const data = new Map();
  const capture = learn(data);
  await capture.finished;
  const native = JSON.parse(data.get(nativeKey));
  assert.deepEqual(native.identity, identity);
  assert.equal(native.record.algorithm, 'Web');
  assert.equal(native.record.params.signature, undefined);
  assert.equal(native.record.params.clienttime, undefined);
  const result = run('claim.js', { data, argument: 'query', replies: [{ body: { status: 1, data: { records: [] } } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET']);
  const params = Object.fromEntries(new URL(result.calls[0].options.url).searchParams);
  const signature = params.signature; delete params.signature;
  for (const k of Object.keys(identity)) assert.equal(params[k], identity[k]);
  assert.equal(signature, sign(params));
  assert.notEqual(params.clienttime, '1790820000');
  assert.equal(result.calls[0].options.headers['User-Agent'], 'iPhone-Test');
  assert.equal(data.has(stateKey), false);
  assert.match(result.notices.at(-1)[2], /今天未领取/);
  assert.equal(JSON.stringify([result.logs, result.notices, capture.logs, capture.notices]).includes('PRIVATE'), false);
});

test('first visit reports readiness once and later visits keep the configured account until explicit recapture', async () => {
  const data = new Map();
  const first = learn(data, 'record', { argument: 'false' });
  await first.finished;
  assert.equal(first.notices[0][1], '签到配置已就绪');
  const saved = Array.from(data);
  const other = { ...identity, userid: '87654321' };
  for (const person of [identity, other]) {
    const repeat = learn(data, 'record', { argument: 'false', person });
    await repeat.finished;
    assert.equal(repeat.notices.length, 0);
    assert.deepEqual(Array.from(data), saved);
  }
  await learn(data, 'record', { argument: 'true', person: other }).finished;
  assert.equal(JSON.parse(data.get(nativeKey)).identity.userid, other.userid);
});

test('automatic capture completes a partial configuration only for the same identity', async () => {
  const data = new Map();
  const partial = learn(data, 'claim', { argument: 'false' });
  await partial.finished;
  assert.equal(partial.notices[0][1], '签到配置待补全');
  const saved = Array.from(data);
  await learn(data, 'record', { argument: 'false', person: { ...identity, userid: '87654321' } }).finished;
  assert.deepEqual(Array.from(data), saved);
  const complete = learn(data, 'record', { argument: 'false' });
  await complete.finished;
  assert.equal(complete.notices[0][1], '签到配置已就绪');
  assert.ok(JSON.parse(data.get(nativeKey)).claim);
});

test('cron can complete the first claim with only an automatically captured Web record, then manual skips it', async () => {
  const data = new Map(); await learn(data, 'record', { argument: 'false' }).finished;
  const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET', 'POST']);
  assert.equal(JSON.parse(data.get(nativeKey)).claim.source, 'cron');
  const manual = run('claim.js', { data, argument: 'manual' });
  await manual.finished;
  assert.equal(manual.calls.length, 0);
  assert.match(manual.notices.at(-1)[2], /今天已确认领取/);
});

test('daily claim reuses a captured POST template, including signed JSON body', async () => {
  const data = new Map(); await learn(data).finished;
  await learn(data, 'claim', { now: historical, body: JSON.stringify({ source_id: 90139, receive_day: dayOf(new Date(historical)) }) }).finished;
  const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET','POST']);
  const post = result.calls[1].options;
  assert.equal(JSON.parse(post.body).receive_day, today);
  const params = Object.fromEntries(new URL(post.url).searchParams);
  const signature = params.signature; delete params.signature;
  assert.equal(signature, sign(params, post.body));
  assert.equal(JSON.parse(data.get(stateKey)).status, 'confirmed');
});

test('failed response, invalid signature, unknown fields and unavailable POST body never become templates', async () => {
  for (const options of [{ status: 0 }, { badSignature: true }, { extra: { unknown: 'value' } }, { noBody: true }]) {
    const data = new Map(); await learn(data).finished;
    await learn(data, 'claim', options).finished;
    assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
  }
});

test('changing account/session invalidates the previous endpoint template', async () => {
  const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
  await learn(data, 'record', { person: { ...identity, token: 'NEW-PRIVATE-TOKEN' } }).finished;
  assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
});

test('query-only mode never claims even when both templates exist and today is unclaimed', async () => {
  const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
  const before = data.get(stateKey);
  const result = run('claim.js', { data, argument: 'query', replies: [{ body: { status: 1, data: { records: [] } } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET']);
  assert.equal(data.get(stateKey), before);
});

test('uncertain claim or different captured account prevents mutation', async () => {
  const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
  data.set(stateKey, JSON.stringify({ userid: identity.userid, date: today, status: 'uncertain' }));
  const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }] });
  await result.finished;
  assert.equal(result.calls.length, 1);
  data.set('kgcv.auth.v1', JSON.stringify({ userid: '87654321', appid: '3114' }));
  const other = run('claim.js', { data }); await other.finished;
  assert.equal(other.calls.length, 0);
  assert.match(other.notices.at(-1)[2], /不同账号/);
});

test('iOS credentials without learned parameters no longer use the failing Android probe', async () => {
  const data = new Map([['kgcv.auth.v1', JSON.stringify(identity)]]);
  const result = run('claim.js', { data, argument: 'manual' }); await result.finished;
  assert.equal(result.calls.length, 0);
  assert.match(result.notices.at(-1)[2], /尚未保存签到配置/);
});

test('legacy caches from another or unidentified client do not block the verified Concept session', async () => {
  for (const appid of ['1005', '3116', '9999', '']) {
    const data = new Map(); await learn(data).finished; await learn(data, 'claim', { now: historical }).finished;
    const before = data.get(nativeKey);
    data.set('kgcv.auth.v1', JSON.stringify({ userid: '87654321', appid, token: 'OTHER-PRIVATE-TOKEN' }));
    const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }] });
    await result.finished;
    assert.deepEqual(result.calls.map(c => c.method), ['GET', 'POST']);
    for (const call of result.calls) {
      const params = new URL(call.options.url).searchParams;
      assert.equal(params.get('userid'), identity.userid);
      assert.equal(params.get('token'), identity.token);
      assert.equal(params.get('appid'), '3114');
    }
    assert.equal(data.get(nativeKey), before);
  }
});

test('manual initialization saves a configuration only after success, then cron can reuse it', async () => {
  const data = new Map(); await learn(data).finished;
  const result = run('claim.js', { data, argument: 'manual',
    replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1, error_code: 0 } }],
    onRequest(method) {
      if (method === 'POST') {
        assert.equal(JSON.parse(data.get(stateKey)).status, 'uncertain');
        assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
      }
    }
  });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET', 'POST']);
  const post = result.calls[1].options;
  const params = Object.fromEntries(new URL(post.url).searchParams);
  const signature = params.signature; delete params.signature;
  assert.equal(signature, sign(params, post.body));
  for (const key of Object.keys(identity)) assert.equal(params[key], identity[key]);
  assert.equal(params.latest_limit, undefined);
  assert.equal(params.source_id, '90139');
  assert.equal(params.receive_day, today);
  assert.equal(post.body, '');
  assert.equal(post.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(JSON.parse(data.get(nativeKey)).claim.source, 'manual');
  assert.equal(JSON.parse(data.get(stateKey)).status, 'confirmed');
  assert.match(result.notices.at(-1)[2], /领取配置已保存/);
  assert.equal(JSON.stringify([result.logs, result.notices]).includes('PRIVATE'), false);

  // A later day's cron run updates the saved date and needs no experimental argument.
  data.set(stateKey, JSON.stringify({ userid: identity.userid, date: '2000-01-01', status: 'confirmed' }));
  const saved = JSON.parse(data.get(nativeKey));
  saved.claim.params.receive_day = '2000-01-01'; data.set(nativeKey, JSON.stringify(saved));
  const cron = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }] });
  await cron.finished;
  assert.deepEqual(cron.calls.map(c => c.method), ['GET', 'POST']);
  assert.equal(new URL(cron.calls[1].options.url).searchParams.get('receive_day'), today);
});

test('first scheduled claim stops when today is claimed, record is unknown or query fails', async () => {
  for (const reply of [
    { body: { status: 1, data: { records: [{ receive_day: today }] } } },
    { body: { status: 1, data: { unknown: true } } },
    { body: { status: 0, error_code: 2006 } },
    { error: 'timeout' }
  ]) {
    const data = new Map(); await learn(data).finished;
    const result = run('claim.js', { data, replies: [reply] });
    await result.finished;
    assert.deepEqual(result.calls.map(c => c.method), ['GET']);
    assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
  }
});

test('failed or timed out scheduled initialization is not learned or retried manually that day', async () => {
  for (const reply of [{ error: 'timeout' }, { body: { status: 0, error_code: 2006, msg: 'err signature PRIVATE+TOKEN==' } }]) {
    const data = new Map(); await learn(data).finished;
    const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, reply] });
    await result.finished;
    assert.deepEqual(result.calls.map(c => c.method), ['GET', 'POST']);
    assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
    assert.equal(JSON.parse(data.get(stateKey)).status, 'uncertain');
    assert.equal(JSON.stringify([result.logs, result.notices]).includes('PRIVATE'), false);
    const again = run('claim.js', { data, argument: 'manual', replies: [{ body: { status: 1, data: { records: [] } } }] });
    await again.finished;
    assert.deepEqual(again.calls.map(c => c.method), ['GET']);
  }
});

test('manual and scheduled claims require a captured claim when only a non-Web record exists', async () => {
  for (const argument of [undefined, 'manual']) {
    const data = new Map(); await learn(data).finished;
    const native = JSON.parse(data.get(nativeKey));
    native.record.algorithm = 'Android Lite';
    data.set(nativeKey, JSON.stringify(native));
    const result = run('claim.js', { data, argument, replies: [{ body: { status: 1, data: { records: [] } } }] });
    await result.finished;
    assert.deepEqual(result.calls.map(c => c.method), ['GET']);
    assert.equal(data.has(stateKey), false);
    assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
    assert.match(result.notices.at(-1)[2], /在 App 中领取一次/);
  }
});

test('successful manual initialization does not overwrite a changed session', async () => {
  const data = new Map(); await learn(data).finished;
  const result = run('claim.js', { data, argument: 'manual',
    replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }],
    onRequest(method) {
      if (method === 'POST') {
        const newer = JSON.parse(data.get(nativeKey)); newer.identity.token = 'NEW-PRIVATE-TOKEN';
        data.set(nativeKey, JSON.stringify(newer));
      }
    }
  });
  await result.finished;
  assert.equal(JSON.parse(data.get(nativeKey)).identity.token, 'NEW-PRIVATE-TOKEN');
  assert.equal(JSON.parse(data.get(nativeKey)).claim, undefined);
  assert.match(result.notices.at(-1)[2], /会话已改变/);
});

test('overlapping manual and scheduled runs submit the first claim only once', async () => {
  const data = new Map(); await learn(data).finished;
  const replies = () => [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }];
  const first = run('claim.js', { data, argument: 'manual', replies: replies() });
  const second = run('claim.js', { data, replies: replies() });
  await Promise.all([first.finished, second.finished]);
  assert.equal([...first.calls, ...second.calls].filter(c => c.method === 'POST').length, 1);
});

function startupRequest(changes = {}) {
  const params = { appid: identity.appid, userid: identity.userid, mid: identity.mid, token: 'NEW+PRIVATE-TOKEN==', ...changes };
  return { url: 'https://gateway.kugou.com/user/v1/info?' + new URLSearchParams(params), headers: {} };
}

test('ordinary App request refreshes token only after Web query succeeds and preserves claim template', async () => {
  const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
  data.set(stateKey, JSON.stringify({ userid: identity.userid, date: today, status: 'uncertain' }));
  const stateBefore = data.get(stateKey);
  const oldNative = JSON.parse(data.get(nativeKey));
  const result = run('claim.js', { data, request: startupRequest(), argument: 'refresh',
    replies: [{ body: { status: 1, error_code: 0, data: { records: [] } } }],
    onRequest() { assert.equal(JSON.parse(data.get(nativeKey)).identity.token, identity.token); }
  });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET']);
  const params = Object.fromEntries(new URL(result.calls[0].options.url).searchParams);
  const signature = params.signature; delete params.signature;
  assert.equal(signature, sign(params));
  assert.equal(params.token, 'NEW+PRIVATE-TOKEN==');
  const saved = JSON.parse(data.get(nativeKey));
  for (const key of Object.keys(identity).filter(k => k !== 'token')) assert.equal(saved.identity[key], identity[key]);
  assert.equal(saved.record.params.token, params.token);
  assert.equal(saved.claim.params.token, params.token);
  assert.equal(saved.claim.algorithm, oldNative.claim.algorithm);
  assert.equal(saved.claim.body, oldNative.claim.body);
  assert.equal(data.get(stateKey), stateBefore);
  assert.equal(JSON.parse(data.get('kgcv.refresh.v1')).status, 'updated');
  assert.equal(result.notices.length, 1);
  assert.equal(JSON.stringify([result.notices, result.logs]).includes('PRIVATE'), false);
  const again = run('claim.js', { data, request: startupRequest(), argument: 'refresh' });
  await again.finished; assert.equal(again.calls.length, 0); assert.equal(again.notices.length, 0);
  // Query mode now uses the updated credential; refresh never grants a duplicate claim.
  const query = run('claim.js', { data, argument: 'query', replies: [{ body: { status: 1, data: { records: [] } } }] });
  await query.finished;
  assert.equal(new URL(query.calls[0].options.url).searchParams.get('token'), params.token);
});

test('refresh rejects unchanged tokens, other apps/accounts/devices, missing identity and script endpoints', async () => {
  const cases = [startupRequest({ token: identity.token }), startupRequest({ appid: '1005' }),
    startupRequest({ userid: '87654321' }), startupRequest({ mid: 'OTHER-DEVICE' }), startupRequest({ mid: '' }),
    startupRequest({ appid: '' }), startupRequest({ token: 'short' })];
  for (const endpoint of [recordPath, claimPath]) cases.push({ ...startupRequest(), url: startupRequest().url.replace('/user/v1/info', endpoint) });
  for (const request of cases) {
    const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
    const before = data.get(nativeKey);
    const result = run('claim.js', { data, request, argument: 'refresh' }); await result.finished;
    assert.equal(result.calls.length, 0); assert.equal(data.get(nativeKey), before); assert.equal(result.notices.length, 0);
  }
});

test('refresh reads authorization fields and case-insensitive App and device headers', async () => {
  const data = new Map(); await learn(data).finished;
  const request = { url: 'https://gateway.kugou.com/user/v1/info', headers: {
    APPID: '3114', MID: identity.mid, Authorization: 'userid=' + identity.userid + '; token=NEW+PRIVATE-TOKEN=='
  } };
  const result = run('claim.js', { data, request, argument: 'refresh', replies: [{ body: { status: 1 } }] });
  await result.finished;
  assert.equal(JSON.parse(data.get(nativeKey)).identity.token, 'NEW+PRIVATE-TOKEN==');
});

test('failed refresh preserves working configuration and throttles startup bursts', async () => {
  for (const reply of [{ error: 'timeout' }, { body: { status: 0, error_code: 2006 } }]) {
    const data = new Map(); await learn(data).finished; await learn(data, 'claim').finished;
    const before = data.get(nativeKey);
    const result = run('claim.js', { data, request: startupRequest(), argument: 'refresh', replies: [reply] });
    const concurrent = run('claim.js', { data, request: startupRequest(), argument: 'refresh' });
    await Promise.all([result.finished, concurrent.finished]);
    assert.deepEqual(result.calls.map(c => c.method), ['GET']); assert.equal(concurrent.calls.length, 0);
    assert.equal(data.get(nativeKey), before); assert.equal(result.notices.length, 0);
    const again = run('claim.js', { data, request: startupRequest(), argument: 'refresh' });
    await again.finished; assert.equal(again.calls.length, 0);
  }
});

test('refresh cannot overwrite concurrent configuration changes', async () => {
  const data = new Map(); await learn(data).finished;
  let newer;
  const result = run('claim.js', { data, request: startupRequest(), argument: 'refresh', replies: [{ body: { status: 1 } }],
    onRequest() {
      newer = JSON.parse(data.get(nativeKey)); newer.identity.token = 'OTHER-PRIVATE-TOKEN';
      data.set(nativeKey, JSON.stringify(newer));
    }
  });
  await result.finished;
  assert.equal(data.get(nativeKey), JSON.stringify(newer));
  assert.equal(JSON.parse(data.get('kgcv.refresh.v1')).status, 'changed');
});

test('capture handles literal plus tokens and rejects duplicate parameters and other clients', async () => {
  const params = { ...identity, clienttime: '1790820000', latest_limit: '100' };
  const url = 'https://gateway.kugou.com' + recordPath + '?' + new URLSearchParams({ ...params, signature: sign(params) });
  const response = { status: 200, body: JSON.stringify({ status: 1 }) };
  const request = { method: 'GET', headers: {}, url: url.replace('%2B', '+') };
  const before = JSON.stringify(request);
  const captured = run('capture.js', { request, response });
  await captured.finished;
  assert.equal(JSON.parse(captured.data.get(nativeKey)).identity.token, identity.token);
  assert.equal(JSON.stringify(request), before);
  for (const invalid of [url + '&token=OTHER-PRIVATE-TOKEN', url.replace('appid=3114', 'appid=3116'), url.replace(recordPath, '/youth/v1/other')]) {
    const data = new Map(captured.data);
    const original = Array.from(data);
    const result = run('capture.js', { data, request: { ...request, url: invalid }, response });
    await result.finished;
    assert.deepEqual(Array.from(data), original);
    assert.equal(JSON.stringify([result.logs, result.notices]).includes('PRIVATE'), false);
  }
});

test('recapturing the intended account replaces a stale legacy account marker', async () => {
  const data = new Map([['kgcv.auth.v1', JSON.stringify({ appid: '3114', userid: '87654321' })]]);
  await learn(data).finished;
  const result = run('claim.js', { data, argument: 'query', replies: [{ body: { status: 1, data: { records: [] } } }] });
  await result.finished;
  assert.equal(result.calls.length, 1);
  assert.equal(JSON.parse(data.get('kgcv.auth.v1')).userid, identity.userid);
});

test('previously saved Web trial configuration works without recapturing and keeps duplicate protection', async () => {
  const record = { method: 'GET', path: recordPath, algorithm: 'Web', params: { ...identity, latest_limit: '100' }, body: '', timeUnit: 's', headers: {} };
  const claim = { method: 'POST', path: claimPath, algorithm: 'Web', params: { ...identity, source_id: '90139', receive_day: '2000-01-01' }, body: '', timeUnit: 's', headers: {}, source: 'web_trial' };
  const data = new Map([[nativeKey, JSON.stringify({ version: 1, identity, record, claim })]]);
  const before = data.get(nativeKey);
  const result = run('claim.js', { data, replies: [{ body: { status: 1, data: { records: [] } } }, { body: { status: 1 } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET', 'POST']);
  assert.equal(data.get(nativeKey), before);
  const again = run('claim.js', { data });
  await again.finished;
  assert.equal(again.calls.length, 0);
});

test('legacy credentials alone never trigger Android fallback requests', async () => {
  for (const appid of ['3114', '3116', '1005', '']) {
    const result = run('claim.js', { data: new Map([['kgcv.auth.v1', JSON.stringify({ ...identity, appid })]]) });
    await result.finished;
    assert.equal(result.calls.length, 0);
    assert.match(result.notices.at(-1)[2], /VIP 领取记录页/);
  }
});

test('query errors redact credentials and never submit a claim', async () => {
  const data = new Map(); await learn(data).finished; await learn(data, 'claim', { now: historical }).finished;
  const before = data.get(stateKey);
  const result = run('claim.js', { data, replies: [{ body: { status: 0, error_code: 51002,
    msg: `signature error token=${identity.token} userid=${identity.userid} mid=${identity.mid} https://gateway.kugou.com/?token=PRIVATE-UNKNOWN`
  } }] });
  await result.finished;
  assert.deepEqual(result.calls.map(c => c.method), ['GET']);
  assert.equal(data.get(stateKey), before);
  const output = JSON.stringify([result.logs, result.notices]);
  assert.match(output, /51002/);
  for (const secret of ['PRIVATE', identity.userid]) assert.equal(output.includes(secret), false);
});

const at = (day, hour, minute = 0, second = 0) => new Date(2026, 11, day, hour, minute, second).getTime();
const records = (...entries) => ({ body: { status: 1, data: { records: entries } } });
const success = { body: { status: 1 } };
async function check(data, now, replies = [], argument) {
  const result = run('claim.js', { data, now, replies, argument });
  await result.finished;
  result.methods = result.calls.map(c => c.method);
  return result;
}

test('two-hour fallback and custom schedules skip premature checks across New Year', async () => {
  const plugin = fs.readFileSync(path.join(project, 'kugou-concept-vip.plugin'), 'utf8');
  assert.ok(plugin.includes('cron = input,"0 */2 * * *"'));
  assert.match(plugin, /response if .*claim\.js\?v=2", \{\$\{enabled\}, \$\{app_check\}, \$\{refresh_enabled\}\}/);
  assert.match(plugin, /generic then script\(.+claim\.js\?v=2", "status"\)/);
  const data = new Map(); await learn(data).finished;
  const first = await check(data, at(31, 14, 20), [records(), success], 'manual');
  assert.match(first.notices.at(-1)[2], /下次可领取时间约为 2027-01-01 14:20:00/);
  assert.equal(JSON.parse(data.get(stateKey)).claimedAt, at(31, 14, 20));
  for (let now = at(31, 14, 30); now <= at(32, 14); now += 1800000) {
    const skipped = await check(data, now);
    assert.deepEqual([skipped.calls, skipped.notices, skipped.waits], [[], [], []]);
  }
  const early = await check(data, at(32, 6), [], 'manual');
  assert.deepEqual(early.methods, []);
  assert.match(early.notices[0][2], /未满 24 小时.*14:20/);
  const due = await check(data, at(32, 14, 30), [records(), success]);
  assert.deepEqual(due.methods, ['GET', 'POST']);
  assert.equal(JSON.parse(data.get(stateKey)).claimedAt, at(32, 14, 30));
});

test('a few seconds of response latency do not cost another half hour', async () => {
  const data = new Map(); await learn(data).finished;
  await check(data, at(30, 6, 0, 3), [records(), success]);
  const due = await check(data, at(31, 6), [records(), success]);
  assert.deepEqual(due.waits, [3250]);
  assert.deepEqual(due.methods, ['GET', 'POST']);
  assert.ok(JSON.parse(data.get(stateKey)).claimedAt >= at(31, 6, 0, 3));
});

test('verified App success updates only the matching clock with recapture off, including after a failed POST', async () => {
  const data = new Map(); await learn(data).finished;
  await check(data, at(30, 6), [records(), { error: 'timeout' }]);
  const pending = data.get(stateKey), config = data.get(nativeKey);
  for (const changes of [{ status: 0 }, { badSignature: true }, { person: { ...identity, userid: '99887766' } },
    { person: { ...identity, mid: 'OTHER-DEVICE' } }]) {
    await learn(data, 'claim', { argument: 'false', now: at(30, 14), ...changes }).finished;
    assert.equal(data.get(stateKey), pending);
  }
  const app = learn(data, 'claim', { argument: 'false', now: at(30, 14, 20) });
  await app.finished;
  assert.match(app.notices[0][2], /2026-12-31 14:20:00/);
  const repeated = learn(data, 'claim', { argument: 'false', now: at(30, 14, 21) });
  await repeated.finished;
  assert.equal(repeated.notices.length, 0);
  assert.equal(data.get(nativeKey), config);
  assert.equal(JSON.parse(data.get(stateKey)).claimedAt, at(30, 14, 20));
  assert.deepEqual((await check(data, at(31, 6))).methods, []);
  assert.deepEqual((await check(data, at(31, 14, 30), [records(), success])).methods, ['GET', 'POST']);
});

test('App success during a scheduled query prevents a second submission', async () => {
  const data = new Map(); await learn(data).finished;
  const cron = run('claim.js', { data, now: at(30, 14), replies: [records()],
    onRequest() { learn(data, 'claim', { argument: 'false', now: at(30, 14) }); }
  });
  await cron.finished;
  assert.deepEqual(cron.calls.map(c => c.method), ['GET']);
  assert.equal(JSON.parse(data.get(stateKey)).claimedAt, at(30, 14));
});

test('time-bearing records restore the cooldown when a local timestamp is missing', async () => {
  for (const entry of [
    { receive_day: '2026-12-30', receive_time: '14:20:00' },
    { claim_time: '2026-12-30 14:20:00' },
    { receive_time: at(30, 14, 20) / 1000 },
    { claim_time: at(30, 14, 20) },
    new Date(at(30, 14, 20)).toISOString()
  ]) {
    const data = new Map(); await learn(data).finished;
    data.set(stateKey, JSON.stringify({ userid: identity.userid, status: 'confirmed', date: '2026-12-30' }));
    const first = await check(data, at(31, 6), [records(entry, '2026-12-01')]);
    assert.deepEqual(first.methods, ['GET']);
    assert.equal(JSON.parse(data.get(stateKey)).claimedAt, at(30, 14, 20));
    assert.deepEqual((await check(data, at(31, 12))).methods, []);
    assert.deepEqual((await check(data, at(31, 14, 30), [records(entry), success])).methods, ['GET', 'POST']);
  }
});

test('explicit cooldown allows a later retry after checking records, even with date-only history', async () => {
  const data = new Map(); await learn(data).finished;
  const declined = await check(data, at(31, 6), [records('2026-12-30'), { body: { status: 0, msg: '距上次领取未满 24 小时' } }]);
  assert.deepEqual(declined.methods, ['GET', 'POST']);
  assert.equal(JSON.parse(data.get(stateKey)).status, 'cooldown');
  assert.deepEqual(declined.notices, []);
  assert.deepEqual((await check(data, at(31, 6, 15))).methods, []);
  assert.deepEqual((await check(data, at(31, 6, 30), [records(), success])).methods, ['GET', 'POST']);
  assert.equal(JSON.parse(data.get(stateKey)).status, 'confirmed');
});

test('ambiguous responses allow one automatic verification, no duplicate submission after midnight', async () => {
  for (const failure of [{ error: 'timeout' }, { body: { status: 0, msg: '请等待 24 小时内到账' } }]) {
    const data = new Map(); await learn(data).finished;
    await check(data, at(30, 23, 30), [records(), failure]);
    assert.equal(JSON.parse(data.get(stateKey)).status, 'uncertain');
    assert.deepEqual((await check(data, at(31, 0), [records()])).methods, ['GET']);
    assert.deepEqual((await check(data, at(31, 6))).methods, []);
    assert.deepEqual((await check(data, at(31, 6), [records()], 'manual')).methods, ['GET']);
    assert.deepEqual((await check(data, at(31, 23, 30), [records(), success])).methods, ['GET', 'POST']);
  }
});

test('recurring query failure sends one warning, then recovers on the next successful check', async () => {
  const data = new Map(); await learn(data).finished;
  assert.equal((await check(data, at(30, 6), [{ error: 'timeout' }])).notices.length, 1);
  assert.equal((await check(data, at(30, 6, 30), [{ error: 'timeout' }])).notices.length, 0);
  assert.deepEqual((await check(data, at(30, 7), [records(), success])).methods, ['GET', 'POST']);
});

async function app(data, now, replies = [], options = {}) {
  const request = startupRequest({ token: identity.token, ...options.person });
  const result = run('claim.js', { data, now, replies, request,
    response: { status: options.httpStatus ?? 200 },
    argument: { enabled: true, refresh_enabled: true, app_check: true, ...options.flags } });
  assert.deepEqual(Object.keys(await result.finished), []);
  result.methods = result.calls.map(c => c.method);
  return result;
}

test('App checks reuse the existing account and avoid waiting or starting a new check during track changes', async () => {
  const data = new Map(); await learn(data).finished;
  await check(data, at(30, 14, 20), [records(), success], 'manual');
  const early = await app(data, at(31, 14, 19, 55));
  assert.deepEqual([early.calls, early.waits, early.notices], [[], [], []]);
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    app(data, at(31, 14, 21), [records(), success])));
  const calls = results.flatMap(r => r.calls);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'POST']);
  assert.ok(calls.every(c => c.options.timeout === 3000));
  assert.deepEqual((await check(data, at(31, 16))).methods, []);
});

test('expired login pauses cron, then a validated same-account App update resumes with a single query', async () => {
  for (const expired of [{ httpStatus: 401 }, { body: { status: 0, msg: '登录状态已过期，请重新登录' } }]) {
    const data = new Map(); await learn(data).finished;
    const failed = await check(data, at(30, 6), [expired]);
    assert.match(failed.notices[0][2], /暂停/);
    assert.deepEqual((await check(data, at(30, 8))).calls, []);
    assert.deepEqual((await app(data, at(30, 9))).calls, []);
    const report = await check(data, at(30, 9), [], 'status');
    assert.deepEqual(report.methods, []);
    assert.match(report.notices[0][2], /已失效/);
    const person = { token: 'NEW-PRIVATE-TOKEN' };
    const resumed = await app(data, at(30, 9, 1), [records(), success], { person });
    assert.deepEqual(resumed.methods, ['GET', 'POST']);
    assert.equal(JSON.parse(data.get(nativeKey)).identity.token, person.token);
    const status = await check(data, at(30, 10), [], 'status');
    assert.deepEqual(status.methods, []);
    assert.match(status.notices[0][2], /验证通过.*\n.*\n.*2026-12-31 09:01:00/);
    assert.doesNotMatch(JSON.stringify([resumed.logs, resumed.notices, status.notices]), /PRIVATE|12345678/);
  }
});

test('App and cron both stop after explicit claim authentication rejection, with no false 24-hour lock', async () => {
  const data = new Map(); await learn(data).finished;
  const rejected = await app(data, at(30, 8), [records(), { body: { status: 0, error_msg: 'token失效' } }]);
  assert.deepEqual(rejected.methods, ['GET','POST']);
  assert.deepEqual((await check(data, at(30, 10))).calls, []);
  const failed = await app(data, at(30, 10, 1), [{ httpStatus: 401 }], { person: { token: 'UNUSABLE-PRIVATE' } });
  assert.deepEqual(failed.methods, ['GET']);
  assert.equal(JSON.parse(data.get(nativeKey)).identity.token, identity.token);
  assert.deepEqual((await check(data, at(30, 12))).calls, []);
  await learn(data,'record',{ argument: 'true', now: at(30, 12, 1) }).finished;
  assert.deepEqual((await check(data, at(30, 14), [records(), success])).methods, ['GET','POST']);
});

test('switches keep refresh independent of automatic claim and ignore unrelated App responses', async () => {
  for (const flags of [{ enabled: false }, { app_check: false }]) {
    const data = new Map(); await learn(data).finished;
    assert.deepEqual((await app(data, at(30, 7), [], { flags })).calls, []);
    const update = await app(data, at(30, 8), [records()], { flags, person: { token: 'NEW-PRIVATE-TOKEN' } });
    assert.deepEqual(update.methods, ['GET']);
    assert.equal(data.has(stateKey), false);
  }
  for (const options of [{ flags: { refresh_enabled: false } }, { httpStatus: 403 },
    { person: { userid: '87654321' } }, { person: { mid: 'OTHER-DEVICE' } }]) {
    const data = new Map(); await learn(data).finished;
    const before = Array.from(data);
    assert.deepEqual((await app(data, at(30, 9), [], options)).calls, []);
    assert.deepEqual(Array.from(data), before);
  }
});

test('temporary App check failure is throttled and manual read-only verification can restore cron', async () => {
  const data = new Map(); await learn(data).finished;
  await app(data, at(30, 8), [{ error: 'timeout' }]);
  assert.deepEqual((await app(data, at(30, 8, 1))).methods, []);
  assert.deepEqual((await app(data, at(30, 8, 10), [{ httpStatus: 401 }])).methods, ['GET']);
  assert.deepEqual((await check(data, at(30, 10))).methods, []);
  assert.deepEqual((await check(data, at(30, 11), [records()], 'query')).methods, ['GET']);
  assert.equal(data.has(stateKey), false);
  assert.deepEqual((await check(data, at(30, 12), [records(), success])).methods, ['GET', 'POST']);
});

test('renewing credentials during cooldown never submits and cannot move the due time', async () => {
  const data = new Map(); await learn(data).finished;
  await check(data, at(30, 14, 20), [records(), success]);
  const saved = data.get(stateKey);
  const person = { token: 'VALID-NEW-PRIVATE' };
  const refreshed = await app(data, at(31, 9), [records()], { person });
  assert.deepEqual(refreshed.methods, ['GET']);
  assert.equal(data.get(stateKey), saved);
  const due = await app(data, at(31, 14, 20), [records(), success], { person });
  assert.deepEqual(due.methods, ['GET','POST']);
});

test('concurrent App and fallback checks share the claim guard, including when the request times out', async () => {
  const data = new Map(); await learn(data).finished;
  const replies = () => [records(), { error: 'timeout' }];
  const [first, second] = await Promise.all([
    app(data, at(30, 8), replies()), check(data, at(30, 8), replies())
  ]);
  assert.equal([...first.methods,...second.methods].filter(m=>m==='POST').length,1);
  assert.equal(JSON.parse(data.get(stateKey)).status,'uncertain');
  assert.deepEqual((await check(data, at(30, 10), [records()])).methods,['GET']);
  assert.deepEqual((await app(data, at(30, 12))).methods,[]);
});
