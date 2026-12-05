import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_ENCRYPTED_BACKUP_FILE,
  CANONICAL_ZIP_BACKUP_FILE,
  getCanonicalBackupFileName,
  isDailyBackupDue,
  isLegacyDuplicateBackupFile,
} from './backupHelpers';

test('getCanonicalBackupFileName returns fixed stable filenames so backups overwrite previous files', () => {
  assert.equal(getCanonicalBackupFileName('encrypted'), CANONICAL_ENCRYPTED_BACKUP_FILE);
  assert.equal(getCanonicalBackupFileName('zip'), CANONICAL_ZIP_BACKUP_FILE);
});

test('isDailyBackupDue checks dailyEnabled, first run, same calendar day, and next day', () => {
  const day1Morning = new Date(2026, 11, 4, 9, 0, 0).getTime();
  const day1Evening = new Date(2026, 11, 4, 21, 0, 0).getTime();
  const day2Morning = new Date(2026, 11, 5, 8, 0, 0).getTime();

  assert.equal(isDailyBackupDue({ dailyEnabled: false, lastDailyRunAt: 0 }, day1Morning), false);
  assert.equal(isDailyBackupDue({ dailyEnabled: true, lastDailyRunAt: 0 }, day1Morning), true);
  assert.equal(
    isDailyBackupDue({ dailyEnabled: true, lastDailyRunAt: day1Morning }, day1Evening),
    false
  );
  assert.equal(
    isDailyBackupDue({ dailyEnabled: true, lastDailyRunAt: day1Evening }, day2Morning),
    true
  );
});

test('isLegacyDuplicateBackupFile identifies numbered/dated duplicates without matching canonical or unrelated files', () => {
  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_Backup.cmbak', 'encrypted'), false);
  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_Backup (1).cmbak', 'encrypted'), true);
  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_Backup_2026-12-03.cmbak', 'encrypted'), true);
  assert.equal(isLegacyDuplicateBackupFile('Personal_Notes.cmbak', 'encrypted'), false);

  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_AllData.zip', 'zip'), false);
  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_AllData_2026-12-04.zip', 'zip'), true);
  assert.equal(isLegacyDuplicateBackupFile('CustomerManager_AllData (2).zip', 'zip'), true);
  assert.equal(isLegacyDuplicateBackupFile('Other.zip', 'zip'), false);
});
