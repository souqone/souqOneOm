const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Stops a script that writes test accounts unless its database is on this machine (CI's is too). */
export function assertLocalDatabase(databaseUrl: string | undefined): void {
  const host = databaseUrl && URL.canParse(databaseUrl) ? new URL(databaseUrl).hostname : undefined;
  if (host && LOCAL_HOSTS.includes(host)) return;
  throw new Error(
    `This seed writes test accounts whose password is public, so it runs only on a database at ${LOCAL_HOSTS.join(', ')}. ` +
      `DATABASE_URL points at ${host ?? 'no readable address'}. Nothing was written.`,
  );
}
