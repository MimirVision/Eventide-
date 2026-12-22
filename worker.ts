/** Eventide on Cloudflare: static files come from the edge, /api goes to the gateway. */
import { gateway, type Env } from './server/gateway.ts';

export default {
  fetch: (req: Request, env: Env) => gateway(req, env),
};
