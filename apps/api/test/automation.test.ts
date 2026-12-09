import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { app } from '../src/app.js'
import { isAutomatedClient, personLimiter } from '../src/middleware/automation.js'

// Owner review: protect AssetCore from agents, LLM crawlers and site tools
// scraping it. Tools that say what they are get refused; an account that
// reads faster than a person can is slowed down.

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

describe('automated clients', () => {
  it('are recognised by what they call themselves', () => {
    for (const ua of [
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
      'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
      'CCBot/2.0 (https://commoncrawl.org/faq/)',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      'Scrapy/2.11 (+https://scrapy.org)',
    ]) expect(isAutomatedClient(ua), ua).toBe(true)
  })

  it('do not include ordinary browsers, or the plain HTTP clients integrations use', () => {
    for (const ua of [CHROME, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'SendGrid Event API', 'Svix-Webhooks/1.24', 'curl/8.7.1', undefined]) {
      expect(isAutomatedClient(ua), String(ua)).toBe(false)
    }
  })

  it('are refused by the API, before sign-in is even looked at', async () => {
    const bot = await request(app).post('/api/auth/login').set('user-agent', 'Mozilla/5.0 (compatible; GPTBot/1.2)').send({ email: 'a@b.c', password: 'x' })
    expect(bot.status).toBe(403)
    expect(bot.body.error).toBe('automated_client')
    const person = await request(app).get('/api/health').set('user-agent', CHROME)
    expect(person.status).toBe(200)
  })

  it('every API answer asks not to be indexed or used for training', async () => {
    const res = await request(app).get('/api/health').set('user-agent', CHROME)
    expect(res.headers['x-robots-tag']).toContain('noindex')
    expect(res.headers['x-robots-tag']).toContain('noai')
  })
})

describe('the per-person request limit', () => {
  const small = express()
  small.use((req, _res, next) => { req.claims = { sub: String(req.headers['x-test-user']) } as never; next() })
  small.use(personLimiter(3))
  small.get('/thing', (_req, res) => res.json({ ok: true }))

  it('stops one person after their allowance, and says when to try again', async () => {
    for (let i = 0; i < 3; i++) expect((await request(small).get('/thing').set('x-test-user', 'ada')).status).toBe(200)
    const over = await request(small).get('/thing').set('x-test-user', 'ada')
    expect(over.status).toBe(429)
    expect(over.body).toEqual({ error: 'too_many_requests', retry_after_seconds: 300 })
  })

  it('counts each person separately, even from the same address', async () => {
    expect((await request(small).get('/thing').set('x-test-user', 'bola')).status).toBe(200)
  })
})
