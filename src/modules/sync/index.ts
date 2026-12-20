import './sync.css';

export { SyncPanel } from './SyncPanel';

export {
  useSyncState,
  getSyncState,
  subscribeSyncState,
  syncNow,
  pushActions,
  mergeActions,
  selectPushable,
  shouldRecover,
  classifyAuthFailure,
  reauthState,
  computeSince,
  stampOf,
  getSince,
  setSince,
  getInstanceId,
  setInstanceId,
  readMine,
  addMine,
  listBackups,
  latestBackup,
  appendBackup,
  restoredActionCount,
  describeRemoteError,
} from '../../lib/remote/sync';

export type {
  SyncAction,
  SyncResult,
  SyncFailure,
  SyncState,
  SyncStatus,
  SyncController,
  ConnectMode,
  PushResult,
  SelectPushableOptions,
  BackupSnapshot,
} from '../../lib/remote/sync';

export { RemoteError } from '../../lib/remote/client';
export type { RemoteErrorKind } from '../../lib/remote/client';

export { getRemoteBase, setRemoteBase, normalizeBase } from '../../lib/remote/config';

export { getSession, setSession, clearSession, getLastUsername, setLastUsername } from '../../lib/remote/token';
export type { RemoteSession, RemoteSessionUser } from '../../lib/remote/token';
