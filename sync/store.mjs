// Reads and writes state.json: on a branch of a GitHub repository, or in a local folder (for testing).
// On GitHub the branch always holds one commit (a new orphan commit, force-moved), so its history
// never grows however often the Mac writes. app/StateStore.cpp does the same in C++.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const BRANCH = 'state';
export const FILE = 'state.json';
// No personal email in the public history.
export const AUTHOR = { name: 'Weather Machine', email: 'state@weather-machine.invalid' };

export function githubStore(repo, token, fetcher = fetch) {
  const api = `https://api.github.com/repos/${repo}`;
  const headers = { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'WeatherMachine' };
  const call = async (method, path, body) => {
    const reply = await fetcher(`${api}${path}`, {
      method, headers: { ...headers, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return reply;
  };
  return {
    async read() {
      const reply = await fetcher(`${api}/contents/${FILE}?ref=${BRANCH}`, { headers: { ...headers, Accept: 'application/vnd.github.raw+json' } });
      if (reply.status === 404) return '';
      if (!reply.ok) throw new Error(`GitHub read ${reply.status}: ${(await reply.text()).slice(0, 200)}`);
      return reply.text();
    },
    async write(text, message = 'state') {
      const tree = await call('POST', '/git/trees', { tree: [{ path: FILE, mode: '100644', type: 'blob', content: text }] });
      if (!tree.ok) throw new Error(`GitHub tree ${tree.status}: ${(await tree.text()).slice(0, 200)}`);
      const commit = await call('POST', '/git/commits', { message, tree: (await tree.json()).sha, parents: [], author: AUTHOR, committer: AUTHOR });
      if (!commit.ok) throw new Error(`GitHub commit ${commit.status}: ${(await commit.text()).slice(0, 200)}`);
      const sha = (await commit.json()).sha;
      let ref = await call('PATCH', `/git/refs/heads/${BRANCH}`, { sha, force: true });
      if (ref.status === 422 || ref.status === 404) ref = await call('POST', '/git/refs', { ref: `refs/heads/${BRANCH}`, sha });
      if (!ref.ok) throw new Error(`GitHub ref ${ref.status}: ${(await ref.text()).slice(0, 200)}`);
      return sha;
    },
  };
}

export function folderStore(dir) {
  return {
    async read() { try { return await readFile(join(dir, FILE), 'utf8'); } catch { return ''; } },
    async write(text) { await mkdir(dir, { recursive: true }); await writeFile(join(dir, FILE), text); },
  };
}
