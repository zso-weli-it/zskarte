import cronTasks from './cron-tasks';

export default ({ env }) => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // only behind a reverse proxy (Traefik): otherwise every client would appear with the proxy's address, and without one the header could be faked
  proxy: { koa: env.bool('ZSK_TRUST_PROXY', false) },
  app: {
    keys: env.array('APP_KEYS'),
  },
  cron: {
    enabled: true,
    tasks: cronTasks,
  },
});
