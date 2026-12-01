import { execFileSync } from 'node:child_process';

export interface AppVersion {
  /** Build number: the commit count, so it goes up with every commit. Empty when unknown. */
  build: string;
  /** Short commit id. */
  commit: string;
  /** Build date, YYYY-MM-DD. */
  built: string;
  /** What the page shows, e.g. "v47 · 78e10c1". */
  label: string;
}

const git = (...args: string[]) => {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};

/**
 * Where the version comes from: APP_BUILD, APP_COMMIT and APP_BUILT when set (the Docker image bakes them in, see
 * `make up`), otherwise the git checkout the app is running from (development), otherwise the date alone.
 */
export function readVersion(env: Record<string, string | undefined> = process.env): AppVersion {
  const build = env.APP_BUILD || git('rev-list', '--count', 'HEAD');
  const commit = env.APP_COMMIT || git('rev-parse', '--short', 'HEAD');
  const built = env.APP_BUILT || git('log', '-1', '--format=%cs');
  const label = build ? `v${build}${commit ? ' · ' + commit : ''}` : built ? `built ${built}` : 'dev';
  return { build, commit, built, label };
}
