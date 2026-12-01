// Run by the Dockerfile after `npm run build`: records the version (date and commits that day) next to the compiled code,
// because the runtime image has no git. Writes nothing when the build has no git history, and the app then shows "dev".
import { writeFileSync } from 'node:fs';
import { versionFromGit } from '../dist/version.js';

const v = versionFromGit();
if (v) {
  writeFileSync(new URL('../dist/version.json', import.meta.url), JSON.stringify(v) + '\n');
  console.log('Version', v.label, v.commit);
} else {
  console.log('No git history in the build, so no version is recorded.');
}
