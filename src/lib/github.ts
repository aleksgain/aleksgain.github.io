// Build-time only. The wire publishes daily, so the figure stays fresh without a
// token on any server. Returns null when unavailable, and the page adapts.
import personal from '../data/personal.json';

export async function commitsLastYear(): Promise<number | null> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'alexkri.net' },
      body: JSON.stringify({
        query: 'query($u:String!){user(login:$u){contributionsCollection{totalCommitContributions}}}',
        variables: { u: personal.githubUsername },
      }),
      signal: AbortSignal.timeout(5000),
    });
    const n = (await res.json())?.data?.user?.contributionsCollection?.totalCommitContributions;
    return typeof n === 'number' ? n : null;
  } catch {
    return null;
  }
}
