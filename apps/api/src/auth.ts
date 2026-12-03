import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import type { DataSource, Customer } from './data.ts';

export class AuthError extends Error {}

export type Authenticator = (req: FastifyRequest) => Promise<Customer>;

/**
 * AUTH_MODE=none: every request is the demo customer (refused in production unless explicitly allowed).
 * AUTH_MODE=oidc: a Bearer access token is verified against the issuer's JWKS (signature, issuer, audience, expiry).
 */
export function createAuthenticator(cfg: Config, data: DataSource, jwks?: JWTVerifyGetKey): Authenticator {
  if (cfg.AUTH_MODE === 'none') {
    return async () => {
      const c = data.resolveCustomer(cfg.DEMO_CUSTOMER_ID);
      if (!c) throw new AuthError('demo customer not found');
      return c;
    };
  }
  const keys = jwks ?? createRemoteJWKSet(new URL(cfg.OIDC_JWKS_URL!));
  return async (req) => {
    const h = req.headers.authorization;
    if (!h || !/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(h)) throw new AuthError('missing bearer token');
    let sub: unknown;
    try {
      const { payload } = await jwtVerify(h.slice(7), keys, { issuer: cfg.OIDC_ISSUER, audience: cfg.OIDC_AUDIENCE, clockTolerance: 30 });
      sub = payload.sub;
    } catch { throw new AuthError('invalid token'); }
    if (typeof sub !== 'string' || !sub) throw new AuthError('token has no subject');
    const c = data.resolveCustomer(sub);
    if (!c) throw new AuthError('unknown customer');
    return c;
  };
}
