import type { NextFunction, Request, Response } from 'express'
import rateLimit from 'express-rate-limit'
import { config } from '../config.js'
import { logger } from '../logger.js'

// AssetCore is a private application. This turns away tools that say what
// they are, and slows down an account that reads faster than a person can.
// It does not stop someone signed in with an ordinary browser copying what
// they see: that is controlled by who is given an account.

// AI and data-collection crawlers, and browsers driven by a script. Plain HTTP
// clients (curl, python-requests) are not here: integrations and the mail
// service's delivery reports are plain HTTP clients. deploy/nginx turns those
// away from the pages, where nothing legitimate uses them.
const AUTOMATED = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-Web|Claude-User|anthropic-ai|CCBot|PerplexityBot|Perplexity-User|Bytespider|Amazonbot|Meta-ExternalAgent|FacebookBot|cohere-ai|Diffbot|ImagesiftBot|Omgili|YouBot|DuckAssistBot|MistralAI|Timpibot|PetalBot|AhrefsBot|SemrushBot|MJ12bot|DotBot|DataForSeoBot|HeadlessChrome|PhantomJS|Puppeteer|Playwright|Selenium|HTTrack|Scrapy/i

export function isAutomatedClient(userAgent: string | undefined): boolean {
  return Boolean(userAgent && AUTOMATED.test(userAgent))
}

/** Refuses named crawlers and scripted browsers, and asks everything else not
 * to index or learn from what the API returns. */
export function keepAutomationOut(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex, noai, noimageai')
  if (isAutomatedClient(req.get('user-agent'))) {
    logger.warn({ ip: req.ip, userAgent: req.get('user-agent'), path: req.path }, 'automated client refused')
    res.status(403).json({ error: 'automated_client' })
    return
  }
  next()
}

const WINDOW_MS = 5 * 60 * 1000

/** One person's requests in five minutes. Counted per signed-in person, not
 * per address: a whole office can share one address, and a limit on the
 * address would lock out everyone for one person's use. Opening a page costs
 * around ten requests, so the default (600) is far above ordinary work and
 * well below a tool walking every record. */
export const personLimiter = (limit: number) => rateLimit({
  windowMs: WINDOW_MS,
  limit,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.claims?.sub ?? 'unknown'}`,
  handler: (req, res) => {
    logger.warn({ userId: req.claims?.sub, ip: req.ip, path: req.path }, 'request limit reached')
    res.status(429).json({ error: 'too_many_requests', retry_after_seconds: Math.ceil(WINDOW_MS / 1000) })
  },
})

export const perPersonLimit = personLimiter(config.RATE_LIMIT_PER_USER)
