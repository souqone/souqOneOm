/**
 * Server flag for the smart home (G15), for apps before client contract 4.
 *
 * Those apps hold the old home and the new one. Their own flags are fixed at build
 * time, so the server decides who gets the new one:
 * - HOME_FEED_V2_ENABLED=true opens it to everyone.
 * - HOME_FEED_V2_ALLOWLIST=<userId>,<userId> opens it to those accounts only,
 *   so it can be opened for the owner first.
 * Both unset means off for everyone, which is the default.
 *
 * They ask GET /api/v1/home/feed/config and keep the old home when the
 * answer is off. GET /api/v1/home/feed answers them 404 HOME_FEED_DISABLED then.
 */
export function isHomeFeedV2On(userId: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HOME_FEED_V2_ENABLED === 'true') return true;
  if (!userId) return false;
  const list = (env.HOME_FEED_V2_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.includes(userId);
}
