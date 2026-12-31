// The rebuild drill happens in GitHub Actions. GitHub's own schedule starts runs
// up to hours late, and Cloudflare blocks its runners, so they cannot ask
// whether it is time either. The Worker knows, so it starts the job.
const WORKFLOW = 'https://api.github.com/repos/aleksgain/aleksgain.github.io/actions/workflows/terraform.yml/dispatches';

export async function startRebuild(token: string | undefined, get: typeof fetch = fetch): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await get(WORKFLOW, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'alexkri-edge' },
      body: JSON.stringify({ ref: 'main', inputs: { task: 'rebuild' } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`rebuild: GitHub answered ${res.status}`);
    return res.ok;
  } catch (e) {
    console.error('rebuild:', e);
    return false;
  }
}
