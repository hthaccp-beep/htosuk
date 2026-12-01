/**
 * Offline check for user profiles stored under the wrong document ID.
 * Reads two local files only; it never connects to Firebase.
 *
 *   1. HTOS full backup: Administration > backup, saved as JSON.
 *   2. Firebase Auth export: firebase auth:export accounts.json --format=json --project <project>
 *      (reads sign-in accounts only, not Firestore, so it uses no database quota).
 *
 * Usage: npx tsx scripts/check-user-profile-keys.ts <backup.json> <accounts.json>
 * Exit code 1 when a profile needs attention, 0 otherwise.
 * Both files contain personal data: keep them off shared drives and delete them afterwards.
 */
import { readFileSync } from 'node:fs';
import { accountsFromAuthExport, auditProfileKeys, formatReport, profilesFromBackup } from '../server/user-profile-key-audit.ts';

const [backupPath, accountsPath] = process.argv.slice(2);
if (!backupPath || !accountsPath) {
  console.error('Usage: npx tsx scripts/check-user-profile-keys.ts <htos-backup.json> <auth-accounts.json>');
  process.exit(2);
}
const report = auditProfileKeys(
  profilesFromBackup(JSON.parse(readFileSync(backupPath, 'utf8'))),
  accountsFromAuthExport(JSON.parse(readFileSync(accountsPath, 'utf8'))),
);
console.log(formatReport(report));
process.exit(report.findings.some(f => f.kind === 'PROFILE_UNDER_OTHER_ID' || f.kind === 'USERNAME_IS_A_UID') ? 1 : 0);
