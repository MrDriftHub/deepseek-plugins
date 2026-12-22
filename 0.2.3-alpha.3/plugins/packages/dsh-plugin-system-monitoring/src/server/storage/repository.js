export class MonitoringRepository {
  /** @param {import('../../contracts/persistence.js').MonitoringPersistenceV1} storage */
  constructor(storage) {
    if (storage?.version !== 1 || typeof storage.open !== 'function')
      throw new Error('Invalid persistence.monitoring v1')
    this.storage = storage
  }
  async open() {
    this.db = await this.storage.open()
  }
  async close() {
    const db = this.db
    this.db = undefined
    await db?.close()
  }
}
