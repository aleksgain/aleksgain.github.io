// The Worker with one extra route, so infra/node/test/rehearse.sh can start a
// drill without waiting for 02:20. Never deployed: wrangler.jsonc names index.ts.
import type { DrillPlan } from '../../../src/lib/evidence.ts';
import worker, { Witness, turnAway, type Env } from '../src/index.ts';

export { Witness };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const witness = env.WITNESS.get(env.WITNESS.idFromName('witness'));
    if (url.pathname !== '/tick') return (await witness.absent()) ? turnAway() : worker.fetch!(request as never, env, ctx);
    const plan = url.searchParams.has('id') ? (Object.fromEntries(url.searchParams) as unknown as DrillPlan) : undefined;
    await witness.tick(plan, 50_000);
    return Response.json(await witness.evidence());
  },
} satisfies ExportedHandler<Env>;
