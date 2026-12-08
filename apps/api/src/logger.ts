import pino from 'pino'
import { config, isDev } from './config.js'

const targets: pino.TransportTargetOptions[] = [
  {
    target: 'pino-roll',
    level: 'info',
    options: { file: `${config.LOGS_DIR}/api`, frequency: 'daily', extension: '.log', mkdir: true },
  },
]

if (isDev) {
  targets.unshift({ target: 'pino-pretty', level: 'debug', options: { colorize: true } })
}

// Request logs used to carry every bearer token and refresh cookie into the
// log files, where anyone who can read a log could replay a session.
const redact = {
  paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  censor: '[redacted]',
}

export const logger = pino({ level: isDev ? 'debug' : 'info', redact }, pino.transport({ targets }))

