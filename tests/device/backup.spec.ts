import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {promisify} from 'node:util';
import {expect} from '@playwright/test';
import {redirectApi} from '../../scripts/device/android/physical-device';
import {authForm,openTab,signIn,signUp,syntheticAccount} from './helpers/account-screens';
import {deviceRunFilePath,isolatedServerPort} from './helpers/device-settings';
import {expectDiaryTotal,recordManually,transactionRow} from './helpers/ledger-screens';
import {test,type PhoneSession} from './helpers/phone-session';
import {startTestServer} from './helpers/test-server';

// The operator's encrypted backup of the ledger, restored onto a fresh server the phone then signs in to.

const runFile=promisify(execFile);

async function runBackupScript({operation,source,destination,keyHex}:{operation:'create'|'restore';source:string;destination:string;keyHex:string}):Promise<void>{
  // The key reaches the script through its environment only; its output carries no key material.
  await runFile(process.execPath,['--import','tsx','scripts/operations/backup.ts',operation,source,destination],{env:{...process.env,SPEELY_BACKUP_KEY:keyHex}});
}

/** Point the phone at a server on the restored ledger for the work, then back at the suite server. */
async function onRestoredServer(phone:PhoneSession,databasePath:string,work:()=>Promise<void>):Promise<void>{
  const server=await startTestServer({port:isolatedServerPort,databasePath});
  try{
    const redirect=await redirectApi(phone.adb.run,{devicePort:phone.settings.appApiPort,serverPort:isolatedServerPort});
    try{
      await phone.relaunch();
      await work();
    }finally{
      await redirect.restore();
      await phone.relaunch();
    }
  }finally{
    await server.stop();
  }
}

test('an encrypted backup restores the ledger as it was: sessions end, the records and exact total return, later records do not',async({onPhone,phone})=>{
  const account=syntheticAccount('백업 복원');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'백업 전 서점',issuer:'백업카드',amountWon:23000,category:'문화'});
  await recordManually(onPhone,{merchant:'백업 전 국수',issuer:'백업카드',amountWon:8500,category:'식비'});

  const keyHex=randomBytes(32).toString('hex');
  const backupPath=deviceRunFilePath(phone.settings.databasePath,'backup');
  const restoredPath=deviceRunFilePath(phone.settings.databasePath,'restored');
  await runBackupScript({operation:'create',source:phone.settings.databasePath,destination:backupPath,keyHex});
  await recordManually(onPhone,{merchant:'백업 후 택시',issuer:'백업카드',amountWon:14000,category:'교통'});
  await expectDiaryTotal(onPhone,45500);
  await runBackupScript({operation:'restore',source:backupPath,destination:restoredPath,keyHex});

  await onRestoredServer(phone,restoredPath,async()=>{
    await expect(authForm(onPhone.page())).toBeVisible();
    await signIn(onPhone,account);
    await expectDiaryTotal(onPhone,31500);
    await openTab(onPhone,'소비 내역');
    await expect(transactionRow(onPhone.page(),'백업 전 서점')).toContainText('23,000원');
    await expect(transactionRow(onPhone.page(),'백업 후 택시')).toHaveCount(0);
  });

  // Back on the suite server, the phone holds the restored server's session, which this server never issued.
  await signIn(onPhone,account);
  await expectDiaryTotal(onPhone,45500);
});
