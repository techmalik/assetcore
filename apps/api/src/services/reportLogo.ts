import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { config } from '../config.js'
import { BUILTIN_DIR } from './builtInChecklists.js'

const BUILT_IN = path.join(BUILTIN_DIR, 'report-logo.png')

/** The logo for an organisation's PDF reports: the one it uploaded (0047),
 * else the one that ships with the app, else none. */
export function reportLogo(orgId: string, uploaded: string | null): Buffer | null {
  const own = uploaded ? path.join(config.FILES_DIR, orgId, uploaded) : null
  const file = own && existsSync(own) ? own : BUILT_IN
  return existsSync(file) ? readFileSync(file) : null
}
