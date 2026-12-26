import { appendFileSync, readdirSync, readFileSync } from 'node:fs';

const repository = 'pondpilot/flowscope';

// A workflow_run can arrive after another push or after the PR has closed.
// Only GitHub's PR number may become the Pages branch, never a contributor's ref.
export function previewBranch(run, pulls) {
  if (run.head_repository?.full_name !== repository) return null;
  const pr = pulls.find(
    (p) =>
      p.state === 'open' &&
      p.base.repo.full_name === repository &&
      p.base.ref === 'master' &&
      p.head.repo?.full_name === repository &&
      p.head.ref === run.head_branch &&
      p.head.sha === run.head_sha
  );
  if (!pr || !Number.isSafeInteger(pr.number) || pr.number < 1) return null;
  return `pr-${pr.number}`;
}

// Pages treats certain files as executable Workers, routing rules or headers.
// Accept only the Vite output and license files that this app distributes.
export function checkSite(directory) {
  const required = new Set(['index.html', 'LICENSE-app.txt', 'NOTICE.txt', 'assets']);
  const icons = ['favicon.svg', 'polly-icon.svg'];
  let wasm = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'assets' && entry.isDirectory()) {
      for (const file of readdirSync(directory + '/assets', { withFileTypes: true })) {
        if (!file.isFile() || !/^[\w-][\w.-]*\.(?:m?js|css|wasm|svg|png|woff2?)$/.test(file.name)) {
          throw new Error('Unexpected file in preview assets');
        }
        if (file.name.endsWith('.wasm')) wasm++;
      }
    } else if (
      !entry.isFile() ||
      entry.name === 'assets' ||
      (!required.has(entry.name) && !icons.includes(entry.name))
    ) {
      throw new Error('Unexpected file in preview root');
    }
    required.delete(entry.name);
  }
  if (required.size || wasm !== 1) throw new Error('Incomplete preview build');
}

if (import.meta.main) {
  const { workflow_run: run } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  // The event's pull_requests array can be empty. Query the live head instead.
  const query = new URLSearchParams({
    base: 'master',
    head: `pondpilot:${run.head_branch}`,
    state: 'open',
  });
  const response = await fetch(`https://api.github.com/repos/${repository}/pulls?${query}`, {
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
  });
  if (!response.ok) throw new Error(`Cannot check pull request (HTTP ${response.status})`);
  const branch = previewBranch(run, await response.json());
  if (branch) {
    checkSite(process.argv[2]);
    const url = `https://${branch}.flowscope-app.pages.dev/`;
    appendFileSync(process.env.GITHUB_OUTPUT, `branch=${branch}\nurl=${url}\n`);
  } else {
    console.log('No open PR at this revision. Skipping preview.');
  }
}
