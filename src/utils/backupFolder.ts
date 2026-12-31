import { db } from '../db';
import { createChunkedBackupBlob, exportAndDownloadBackup, parseAndMigrateBackupStrict, shareBackupViaWebShare } from './backup';
import { getBusinessDay } from './date';
import { deleteDeviceValue, getDeviceValue, setDeviceValue } from './deviceStore';

// Not in TypeScript's DOM types: only Chromium browsers on computers have these.
type PermissionMode = { mode: 'readwrite' };
export type BackupFolder = FileSystemDirectoryHandle & {
  queryPermission(opts: PermissionMode): Promise<PermissionState>;
  requestPermission(opts: PermissionMode): Promise<PermissionState>;
  values(): AsyncIterable<FileSystemHandle>;
};
type DirectoryPicker = (opts: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<BackupFolder>;

const FOLDER_KEY = 'backupFolder';
const DEVICE_ID_KEY = 'deviceId';
const KEEP_RECENT = 30;

export type FolderBackupResult =
  | { status: 'saved'; filename: string }
  | { status: 'no-folder' }
  | { status: 'needs-permission' };

function getPicker(): DirectoryPicker | undefined {
  return (globalThis as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker?.bind(globalThis);
}

export function isBackupFolderSupported(): boolean {
  return getPicker() !== undefined;
}

export function getBackupFolder(): Promise<BackupFolder | undefined> {
  return getDeviceValue<BackupFolder>(FOLDER_KEY);
}

export function forgetBackupFolder(): Promise<void> {
  return deleteDeviceValue(FOLDER_KEY);
}

/** Returns null when the user closes the picker. */
export async function chooseBackupFolder(): Promise<BackupFolder | null> {
  const pick = getPicker();
  if (!pick) throw new Error('Bu tarayıcı klasöre otomatik yedeklemeyi desteklemiyor.');
  let folder: BackupFolder;
  try {
    folder = await pick({ id: 'esnaf-yedek', mode: 'readwrite', startIn: 'documents' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
  if (await hasFile(folder, 'Baslat.bat')) {
    throw new Error('Uygulamanın kendi klasörü seçilemez. Yedekler müşteri bilgisi içerir, ayrı bir klasör seçin.');
  }
  await setDeviceValue(FOLDER_KEY, folder);
  return folder;
}

async function hasFile(folder: BackupFolder, name: string): Promise<boolean> {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

/** Marks this browser's files, so two devices sharing a folder never remove each other's backups. */
async function getDeviceId(): Promise<string> {
  const saved = await getDeviceValue<string>(DEVICE_ID_KEY);
  if (saved) return saved;
  const id = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  await setDeviceValue(DEVICE_ID_KEY, id);
  return id;
}

function buildFolderFilename(at: number, deviceId: string): string {
  const time = new Date(at).toTimeString().slice(0, 8).replace(/:/g, '');
  return `esnaf-yedek-${getBusinessDay(at, 0)}-${time}-${deviceId}.json`;
}

/** Keeps the newest files plus the last one of every month. Names sort by date. */
export function selectOldBackups(names: string[], deviceId: string): string[] {
  const own = names
    .filter(n => new RegExp(`^esnaf-yedek-\\d{4}-\\d{2}-\\d{2}-\\d{6}-${deviceId}\\.json$`).test(n))
    .sort()
    .reverse();
  const months = new Set<string>();
  return own.filter((name, i) => {
    const month = name.slice('esnaf-yedek-'.length, 'esnaf-yedek-YYYY-MM'.length);
    const lastOfMonth = !months.has(month);
    months.add(month);
    return i >= KEEP_RECENT && !lastOfMonth;
  });
}

async function pruneOldBackups(folder: BackupFolder, deviceId: string): Promise<void> {
  const names: string[] = [];
  for await (const entry of folder.values()) {
    if (entry.kind === 'file') names.push(entry.name);
  }
  for (const name of selectOldBackups(names, deviceId)) await folder.removeEntry(name);
}

/** mayAsk needs a recent click: browsers only show the permission question then. */
export async function backupToFolder({ mayAsk }: { mayAsk: boolean }): Promise<FolderBackupResult> {
  const folder = await getBackupFolder();
  if (!folder) return { status: 'no-folder' };
  let permission = await folder.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted' && mayAsk) permission = await folder.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return { status: 'needs-permission' };

  const exportedAt = Date.now();
  const deviceId = await getDeviceId();
  const filename = buildFolderFilename(exportedAt, deviceId);
  const blob = await createChunkedBackupBlob(exportedAt);
  const file = await folder.getFileHandle(filename, { create: true });
  try {
    const writer = await file.createWritable();
    await writer.write(blob);
    await writer.close();
    // Only a file that can be read back and restored counts as a backup
    parseAndMigrateBackupStrict(await (await file.getFile()).text());
  } catch (err) {
    // A broken file left here could later push out a good one
    await folder.removeEntry(filename).catch(() => undefined);
    throw err;
  }
  await db.settings.update('main', { lastBackupAt: exportedAt });
  await pruneOldBackups(folder, deviceId).catch(() => undefined);
  return { status: 'saved', filename };
}

/** Backup started by a click: the chosen folder first, then sharing on phones, then a download. */
export async function saveBackup(): Promise<string | null> {
  const result = await backupToFolder({ mayAsk: true }).catch(() => null);
  if (result?.status === 'saved') return `Yedek klasöre kaydedildi: ${result.filename}`;
  if (!isBackupFolderSupported()) {
    const shared = await shareBackupViaWebShare();
    if (shared === 'shared') return 'Yedek dosyası paylaşıldı.';
    if (shared === 'cancelled') return null;
  }
  const filename = await exportAndDownloadBackup();
  return result?.status === 'no-folder'
    ? `Yedek indirildi: ${filename}`
    : `Yedek klasörüne yazılamadı, dosya indirildi: ${filename}`;
}
