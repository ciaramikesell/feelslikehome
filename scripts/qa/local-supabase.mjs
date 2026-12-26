// A throwaway local stand-in for a Supabase project: the test database behind a
// real PostgREST, and just enough of the Auth API for email sign-in. It lets the
// whole signed-in app run in a browser with invented accounts, and reaches no
// real project. Needs FLH_TEST_PGHOST and FLH_TEST_POSTGREST_BIN
// (docs/database-tests.md).
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createTestDatabase } from '../../test/support/supabaseDb.mjs';

const SECRET = `flh-local-${randomUUID()}-${randomUUID()}`;
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
export const PASSWORD = 'invented-password';

export async function startLocalSupabase({ port = 54391 } = {}) {
  const db = createTestDatabase();
  db.exec(`
    do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
    grant anon, authenticated, service_role to authenticator;
    create or replace function auth.uid() returns uuid language sql stable as $f$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;`);
  const restPort = port + 1;
  const rest = spawn(process.env.FLH_TEST_POSTGREST_BIN, [], {
    env: {
      PATH: process.env.PATH, PGRST_DB_URI: `postgres://authenticator@${process.env.FLH_TEST_PGHOST}:${process.env.FLH_TEST_PGPORT || 5432}/${db.name}`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_DB_POOL: '10',
      PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(restPort), PGRST_LOG_LEVEL: 'crit',
    },
    stdio: 'ignore',
  });

  const userOf = (where) => {
    const row = db.admin(`select id, email, raw_user_meta_data from auth.users where ${where}`)[0];
    return row && { id: row.id, aud: 'authenticated', role: 'authenticated', email: row.email, user_metadata: row.raw_user_meta_data, app_metadata: {}, created_at: new Date().toISOString() };
  };
  const session = (user) => {
    const now = Math.floor(Date.now() / 1000);
    const head = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email, iat: now - 5, exp: now + 7200 })}`;
    return { access_token: `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`, token_type: 'bearer', expires_in: 7200, expires_at: now + 7200, refresh_token: user.id, user };
  };
  const auth = (req, body) => {
    const uuid = /^[0-9a-f-]{36}$/;
    if (req.url.startsWith('/auth/v1/token')) {
      const user = body.refresh_token ? (uuid.test(body.refresh_token) && userOf(`id = '${body.refresh_token}'`)) : body.password === PASSWORD && userOf(`email = '${String(body.email).replaceAll("'", "''")}'`);
      return user ? [200, session(user)] : [400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }];
    }
    if (req.url.startsWith('/auth/v1/user')) {
      const sub = (() => { try { return JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).sub; } catch { return ''; } })();
      const user = uuid.test(sub) && userOf(`id = '${sub}'`);
      return user ? [200, user] : [401, { code: 401, msg: 'invalid token' }];
    }
    return [204, null];
  };

  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS).end(); return; }
    if (req.url.startsWith('/rest/v1/')) {
      const headers = { ...req.headers, host: `127.0.0.1:${restPort}` };
      // Supabase's gateway treats the publishable key alone as an anonymous caller.
      if (!/^Bearer \S+\.\S+\.\S+$/.test(headers.authorization || '')) delete headers.authorization;
      const upstream = httpRequest({ host: '127.0.0.1', port: restPort, method: req.method, path: req.url.slice('/rest/v1'.length), headers }, (answer) => { res.writeHead(answer.statusCode, { ...answer.headers, ...CORS }); answer.pipe(res); });
      upstream.on('error', () => res.writeHead(502, CORS).end());
      req.pipe(upstream);
      return;
    }
    let text = '';
    req.on('data', (chunk) => { text += chunk; }).on('end', () => {
      const [status, body] = req.url.startsWith('/auth/v1/') ? auth(req, text ? JSON.parse(text) : {}) : [404, { message: 'not found' }];
      res.writeHead(status, { ...CORS, 'content-type': 'application/json' }).end(body ? JSON.stringify(body) : '');
    });
  });
  await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  const ready = async () => { try { return (await fetch(`http://127.0.0.1:${restPort}/`)).status < 500; } catch { return false; } };
  for (let i = 0; !(await ready()); i += 1) {
    if (i > 100) throw new Error('PostgREST did not start');
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  return { db, url: `http://127.0.0.1:${port}`, async stop() { server.close(); server.closeAllConnections(); rest.kill(); db.drop(); } };
}
