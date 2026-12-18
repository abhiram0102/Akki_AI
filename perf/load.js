import http from 'k6/http';
import crypto from 'k6/crypto';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';

const tokens = new SharedArray('users', () => JSON.parse(open('/load/tokens.json')));
const tool = new Trend('tool_ms', true);
const sse = new Trend('sse_complete_ms', true);
const errors = new Counter('invalid_responses');
const good = new Counter('valid_responses');
const rate = Number(__ENV.RATE || 150);
const mode = __ENV.MODE || 'mixed';
const duration = Number(__ENV.SECONDS_RUN || 60);
export const options = {
  scenarios: { traffic: { executor: 'constant-arrival-rate', rate, timeUnit: '1s',
    duration: duration + 's', preAllocatedVUs: 360, maxVUs: 360, gracefulStop: '10s' } },
  thresholds: {
    invalid_responses: ['count==0'], dropped_iterations: ['count==0'],
    valid_responses: ['count>=' + duration * rate], http_reqs: ['rate>=150'],
    ...(mode === 'sse' ? {} : {tool_ms: ['p(95)<800']}),
    ...(mode === 'tool' ? {} : {sse_complete_ms: ['p(95)<1200']}),
  },
};
export default function () {
  const n = exec.scenario.iterationInTest;
  const stream = mode === 'sse' || (mode === 'mixed' && n % 2 === 1);
  const text = 'AKKI benchmark ' + n;
  const path = stream ? '/api/chat/stream' : '/api/tools/execute';
  const payload = stream ? {content: text, talk_mode: true} : {toolName:'sha256', params:{text}};
  const response = http.post('http://akki-perf-api:5000' + path, JSON.stringify(payload), {
    headers: {'Content-Type':'application/json', Authorization:'Bearer ' + tokens[n % tokens.length]},
    timeout: '5s',
  });
  let valid = false;
  try {
    valid = response.status === 200 && (stream ?
      response.headers['Content-Type'].includes('text/event-stream') &&
      response.body.trim().split(/\n\n/).map(line => {
        const event = JSON.parse(line.slice(6));
        return event.type === 'token' ? event.text : event.type;
      }).join('') === 'hello world!done' :
      response.json('digest') === crypto.sha256(text, 'hex'));
  } catch (_) {}
  if (valid) (stream ? sse : tool).add(response.timings.duration);
  else if (n < 3) console.error(path, response.status, String(response.body).slice(0,120));
  errors.add(valid ? 0 : 1);
  good.add(valid ? 1 : 0);
}
