import { SignJWT, jwtVerify } from 'jose'
import { config } from '../config.js'

const secret = new TextEncoder().encode(config.JWT_SECRET)

export type AccessClaims = {
  sub: string
  email: string
  org_id: string | null
  role_key: string | null
  // Effective site scope resolved at token-issue time; null = all sites.
  site_ids: string[] | null
  // Per-user capability grants beyond the role baseline.
  extra_caps: string[]
  // Per-user removals: role defaults taken away from this person.
  removed_caps: string[]
  // True while the account still has to choose its own password. Carried in
  // the token so the gate can refuse such a caller without a database read on
  // every request.
  must_change_password?: boolean
}

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  return new SignJWT({
    email: claims.email,
    org_id: claims.org_id,
    role_key: claims.role_key,
    site_ids: claims.site_ids,
    extra_caps: claims.extra_caps,
    // Left out when empty, so an ordinary token is no bigger.
    ...(claims.removed_caps?.length ? { removed_caps: claims.removed_caps } : {}),
    // Left out entirely when false, so an ordinary token is no bigger.
    ...(claims.must_change_password === true ? { mcp: true } : {}),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(config.JWT_ACCESS_TTL)
    .sign(secret)
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  const { payload } = await jwtVerify(token, secret)
  return {
    sub: payload.sub as string,
    email: payload.email as string,
    org_id: (payload.org_id as string) ?? null,
    role_key: (payload.role_key as string) ?? null,
    site_ids: (payload.site_ids as string[] | null) ?? null,
    extra_caps: (payload.extra_caps as string[]) ?? [],
    removed_caps: (payload.removed_caps as string[]) ?? [],
    must_change_password: payload.mcp === true,
  }
}
