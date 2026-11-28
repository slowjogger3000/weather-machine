// The fallback conductor (Phase 7), run by GitHub Actions every 30 minutes (.github/workflows/fallback.yml
// in the player repository). While the Mac has been quiet for 10 minutes it adds MET Locationforecast
// values to state.json as timed inputs, so the web player follows the weather without the Mac.
//
//   node sync/fallback.mjs                 GITHUB_REPOSITORY, GITHUB_TOKEN and MET_CONTACT from the environment
//   node sync/fallback.mjs --dir <folder>  a local state.json instead (testing)
import { parseLog, fallbackStep } from './log.mjs';
import { githubStore, folderStore } from './store.mjs';

const dirFlag = process.argv.indexOf('--dir');
const store = dirFlag > 0 ? folderStore(process.argv[dirFlag + 1]) : githubStore(process.env.GITHUB_REPOSITORY, process.env.GITHUB_TOKEN);
const log = parseLog(await store.read());
const { result, changed } = await fallbackStep(log, Date.now(), process.env.MET_CONTACT ?? '');
if (changed) await store.write(JSON.stringify(log), `fallback: ${result}`);
console.log(`fallback: ${result}${changed ? ' (written)' : ''}`);
