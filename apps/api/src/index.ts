import { config } from './config.js'
import { logger } from './logger.js'
import { app } from './app.js'
import { startJobs } from './jobs.js'
import { installBuiltInChecklistsQuietly } from './services/builtInChecklists.js'

app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, tz: config.TZ }, 'AssetCore API listening')
  startJobs()
  // The checklists that ship with the app (0046), for any organisation that
  // does not have them yet. Not awaited: the API is up either way.
  void installBuiltInChecklistsQuietly()
})
