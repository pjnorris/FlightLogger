import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export interface AppVersion {
  /** yyyy.mm.dd.x: the date of the latest commit and how many commits were made on that day (1 for the first). */
  label: string;
  /** Short commit id. */
  commit: string;
  /** Date of the latest commit, YYYY-MM-DD. */
  built: string;
}

const git = (...args: string[]) => {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};

/** The version of the git checkout in the current folder, or null when there is none. */
export function versionFromGit(): AppVersion | null {
  const built = git('log', '-1', '--format=%cs');
  if (!/^\d{4}-\d\d-\d\d$/.test(built)) return null;
  const sameDay = git('log', '--format=%cs').split('\n').filter((d) => d === built).length;
  return { label: `${built.replace(/-/g, '.')}.${sameDay}`, commit: git('rev-parse', '--short', 'HEAD'), built };
}

/**
 * Where the version comes from: the version.json written into the Docker image when it was built (the image has no git),
 * otherwise the git checkout the app runs from (development), otherwise "dev".
 */
export function readVersion(file = new URL('./version.json', import.meta.url)): AppVersion {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof v?.label === 'string' && v.label) return { label: v.label, commit: String(v.commit ?? ''), built: String(v.built ?? '') };
  } catch { /* not a built image */ }
  return versionFromGit() ?? { label: 'dev', commit: '', built: '' };
}
