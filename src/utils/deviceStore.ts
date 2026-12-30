import Dexie, { type Table } from 'dexie';

/** Things that belong to this browser only. Kept apart so backups and restores never touch them. */
class DeviceDB extends Dexie {
  kv!: Table<{ key: string; value: unknown }, string>;

  constructor() {
    super('esnaf-gramaj-device');
    this.version(1).stores({ kv: 'key' });
  }
}

const deviceDb = new DeviceDB();

export async function getDeviceValue<T>(key: string): Promise<T | undefined> {
  return (await deviceDb.kv.get(key))?.value as T | undefined;
}

export async function setDeviceValue(key: string, value: unknown): Promise<void> {
  await deviceDb.kv.put({ key, value });
}

export async function deleteDeviceValue(key: string): Promise<void> {
  await deviceDb.kv.delete(key);
}
