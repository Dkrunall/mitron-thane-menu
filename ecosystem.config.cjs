// PM2 process file for the Mitron server (VPS).
//   pm2 start ecosystem.config.cjs   then   pm2 save   (and once: pm2 startup)
//
// Fill the values in /etc/mitron/push-worker.env (not committed), e.g.:
//   PUSH_DRAIN_URL=https://thane.mitroncafe.in/api/push/drain
//   PUSH_WORKER_SECRET=<same long random value as the app>
module.exports = {
  apps: [
    {
      name: 'mitron-push-worker',
      script: 'scripts/push-worker.mjs',
      node_args: `--env-file=${process.env.PUSH_WORKER_ENV_FILE || '/etc/mitron/push-worker.env'}`,
      instances: 1,
      autorestart: true,
      max_restarts: 50,
      restart_delay: 5000,
      max_memory_restart: '150M',
      time: true,
    },
  ],
};
