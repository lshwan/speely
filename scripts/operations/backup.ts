import {backupKey,createEncryptedBackup,restoreEncryptedBackup} from '../../server/backup/backup';

const [operation,source,destination,...extra]=process.argv.slice(2);

try{
  if(!['create','restore'].includes(operation)||!source||!destination||extra.length)
    throw new Error('Usage: npx tsx scripts/operations/backup.ts create|restore SOURCE DESTINATION');

  const key=backupKey(process.env.SPEELY_BACKUP_KEY);

  try{
    const result=operation==='create'?await createEncryptedBackup(source,destination,key):await restoreEncryptedBackup(source,destination,key);
    console.log(JSON.stringify({operation,...result}));
  }finally{
    key.fill(0);
  }
}catch(error){
  console.error(error instanceof Error?error.message:'Backup operation failed.');
  process.exitCode=1;
}
