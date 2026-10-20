package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Device-only encrypted inbox. Never logs source text or transmits it itself; the in-app reader sends redacted text to the server's Jev. */
final class CaptureStore {
    private static final String ALIAS = "speely.capture.v1";
    /** The auto-read disclosure the user last saved under; an older one (on-device model, no upload) does not authorize Jev reading. */
    static final String AUTO_READ_DISCLOSURE = "jev-1";
    static boolean autoReadAuthorized(SharedPreferences config){
        return config.getBoolean("autoRead",false)&&AUTO_READ_DISCLOSURE.equals(config.getString("autoReadDisclosure",""));
    }
    private static final long TTL = 7L * 24 * 60 * 60 * 1000;
    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if (!store.containsAlias(ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            generator.generateKey();
        }
        return (SecretKey)store.getKey(ALIAS, null);
    }
    static synchronized JSONArray read(Context context) throws Exception {
        return readArray(context,"queue");
    }
    private static JSONArray readArray(Context context,String field) throws Exception {
        String encoded = context.getSharedPreferences("speely_private_capture", Context.MODE_PRIVATE).getString(field, null);
        if (encoded == null) return new JSONArray();
        String[] parts = encoded.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        JSONArray records = new JSONArray(new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
        JSONArray alive = new JSONArray(); long now = System.currentTimeMillis();
        for (int i=0;i<records.length();i++) { JSONObject r=records.getJSONObject(i); if(now-r.getLong("receivedAt")<TTL)alive.put(r); }
        if(alive.length()!=records.length()&&!context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).edit().putString(field,seal(alive)).commit())throw new Exception("Storage failed");
        return alive;
    }
    static synchronized JSONArray readForOwner(Context context,String owner) throws Exception {
        String current=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE).getString("ownerId","");
        return owner!=null&&!owner.isEmpty()&&owner.equals(current)?read(context):new JSONArray();
    }
    private static String seal(JSONArray records) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,key());
        return Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(cipher.doFinal(records.toString().getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
    }
    private static void write(Context context, JSONArray records) throws Exception {
        if(!context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).edit().putString("queue",seal(records)).commit())throw new Exception("Storage failed");
    }
    private static String notificationDigest(String sourceId) throws Exception {
        return Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(sourceId.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
    }
    static synchronized void enqueue(Context context,String owner,String source,String sourceId,String raw) throws Exception {
        android.content.SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(owner==null||owner.isEmpty()||!config.getBoolean("enabled",false)||!owner.equals(config.getString("ownerId","")))return;
        if(raw==null||raw.length()>12000)return;
        // Only a broad financial-message filter, not a bank-format parser.
        if(!(raw.contains("승인")||raw.contains("결제")||raw.contains("취소")||raw.contains("환불")))return;
        JSONArray records=read(context);
        for(int i=0;i<records.length();i++)if(records.getJSONObject(i).getString("sourceId").equals(sourceId))return;
        if("notification".equals(source)){
            JSONArray receipts=readArray(context,"notificationReceipts");String digest=notificationDigest(sourceId);
            for(int i=0;i<receipts.length();i++)if(digest.equals(receipts.getJSONObject(i).getString("digest")))return;
        }
        if(records.length()>=500)throw new Exception("Inbox full");
        records.put(new JSONObject().put("id",UUID.randomUUID().toString()).put("source",source).put("sourceId",sourceId)
            .put("raw",raw).put("receivedAt",System.currentTimeMillis()));
        write(context,records);
        CaptureReadScheduler.kick(context);
    }
    // Reserve before inference, so process death cannot reset the retry budget.
    // The clock parameter is internal; the public bridge always supplies wall time.
    static synchronized JSONObject beginRead(Context context,String owner,String id,long now) throws Exception {
        return reserveRead(context,owner,id,now,false);
    }
    static synchronized JSONObject beginBackgroundRead(Context context,String owner,String id,long now) throws Exception {
        return reserveRead(context,owner,id,now,true);
    }
    private static JSONObject reserveRead(Context context,String owner,String id,long now,boolean background) throws Exception {
        requireOwner(context,owner);
        android.content.SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(!config.getBoolean("enabled",false)||!autoReadAuthorized(config))return null;
        JSONArray records=read(context);
        for(int i=0;i<records.length();i++){
            JSONObject record=records.getJSONObject(i);
            if(!record.getString("id").equals(id))continue;
            int attempts=record.optInt("readAttempts",0);
            boolean resume=background&&record.optBoolean("backgroundResume",false);
            if(record.has("extraction")||record.has("modelOutput")||(!resume&&attempts>=3)||record.optLong("nextReadAt",0)>now)return null;
            int count=resume?attempts:attempts+1;
            String attemptId=UUID.randomUUID().toString();
            long nextReadAt=now+(count==1?5L:15L)*60*1000;
            record.put("readAttempts",count).put("nextReadAt",nextReadAt).put("readAttemptId",attemptId).put("backgroundResume",false);
            write(context,records);
            return new JSONObject().put("attemptId",attemptId).put("readAttempts",count).put("nextReadAt",nextReadAt);
        }
        return null;
    }
    static synchronized void saveExtraction(Context context,String owner,String id,String attemptId,String extraction) throws Exception {
        if(extraction==null||extraction.length()>50000)throw new Exception("Invalid result");
        JSONArray result=new JSONArray(extraction);
        if(result.length()<1||result.length()>100)throw new Exception("Invalid result count");
        saveReadResult(context,owner,id,attemptId,"extraction",result);
    }
    // Kept separate from validated review rows; JS must validate before showing a draft.
    static synchronized void saveModelOutput(Context context,String owner,String id,String attemptId,String output) throws Exception {
        if(output==null||output.length()>50000)throw new Exception("Invalid result");
        JSONArray rows=new JSONObject(output).getJSONArray("transactions");
        if(rows.length()<1||rows.length()>100)throw new Exception("Invalid result count");
        saveReadResult(context,owner,id,attemptId,"modelOutput",output);
    }
    static synchronized void saveModelSection(Context context,String owner,String epoch,String id,String attemptId,int index,String output) throws Exception {
        requireOwner(context,owner);
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(!CaptureReadScheduler.enabled(context)||!epoch.equals(config.getString("backgroundEpoch","")))throw new Exception("Capture changed");
        if(output==null||output.length()>50000)throw new Exception("Invalid output");
        new JSONObject(output).getJSONArray("transactions");
        JSONArray records=read(context);
        for(int i=0;i<records.length();i++){
            JSONObject record=records.getJSONObject(i);if(!id.equals(record.getString("id")))continue;
            if(attemptId==null||attemptId.isEmpty()||!attemptId.equals(record.optString("readAttemptId","")))throw new Exception("Read attempt changed");
            if(record.has("extraction")||record.has("modelOutput"))return;
            int total=CaptureSections.split(record.getString("raw")).size();
            JSONArray outputs=record.optJSONArray("modelProgress");if(outputs==null)outputs=new JSONArray();
            if(index!=outputs.length()||index>=total)throw new Exception("Section changed");
            outputs.put(output);
            JSONObject envelope=new JSONObject().put("format","sections-v1").put("outputs",outputs);
            if(envelope.toString().length()>50000)throw new Exception("Result too large");
            int count=0;for(int j=0;j<outputs.length();j++)count+=new JSONObject(outputs.getString(j)).getJSONArray("transactions").length();
            if(count>100)throw new Exception("Too many transactions");
            if(outputs.length()==total){
                if(count==0)throw new Exception("No transactions");
                record.put("modelOutput",envelope.toString());record.remove("modelProgress");record.remove("backgroundResume");
            }else{
                record.put("modelProgress",outputs).put("backgroundResume",true).put("nextReadAt",0);
            }
            write(context,records);return;
        }
        throw new Exception("Record no longer exists");
    }
    private static void saveReadResult(Context context,String owner,String id,String attemptId,String field,Object result) throws Exception {
        android.content.SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(!config.getBoolean("enabled",false)||!autoReadAuthorized(config)||!owner.equals(config.getString("ownerId","")))throw new Exception("Owner changed");
        JSONArray records=read(context);
        for(int i=0;i<records.length();i++)if(records.getJSONObject(i).getString("id").equals(id)){
            JSONObject record=records.getJSONObject(i);
            if(attemptId==null||attemptId.isEmpty()||!attemptId.equals(record.optString("readAttemptId","")))throw new Exception("Read attempt changed");
            if(record.has("extraction")||record.has("modelOutput"))return;
            record.put(field,result);record.remove("modelProgress");record.remove("backgroundResume");write(context,records);return;
        }
        throw new Exception("Record no longer exists");
    }
    private static void requireOwner(Context context,String owner) throws Exception {
        String current=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE).getString("ownerId","");
        if(owner==null||owner.isEmpty()||!owner.equals(current))throw new Exception("Owner changed");
    }
    static synchronized void acknowledge(Context context,String owner,String id) throws Exception {
        requireOwner(context,owner);
        if(id==null||id.isEmpty())throw new Exception("Missing record");
        JSONArray previous=read(context), next=new JSONArray();JSONObject removed=null;
        for(int i=0;i<previous.length();i++){JSONObject record=previous.getJSONObject(i);if(!record.getString("id").equals(id))next.put(record);else removed=record;}
        if(removed==null)return;
        SharedPreferences.Editor edit=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).edit();
        if("notification".equals(removed.getString("source"))){
            JSONArray receipts=readArray(context,"notificationReceipts");
            // Keep the pending record if the bounded receipt store cannot accept
            // another acknowledgement; never silently evict replay protection.
            if(receipts.length()>=10000)throw new Exception("Notification receipts full");
            receipts.put(new JSONObject().put("digest",notificationDigest(removed.getString("sourceId"))).put("receivedAt",System.currentTimeMillis()));
            edit.putString("notificationReceipts",seal(receipts));
        }
        // Receipt and removal commit atomically, including across process death.
        if(!edit.putString("queue",seal(next)).commit())throw new Exception("Storage failed");
    }
    static synchronized void suspendForOwner(Context context,String owner) throws Exception {
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(owner==null||owner.isEmpty()||!owner.equals(config.getString("ownerId","")))return;
        if(!config.edit().putBoolean("enabled",false).putBoolean("autoRead",false).putBoolean("backgroundRead",false).putString("backgroundEpoch",UUID.randomUUID().toString()).commit())
            throw new Exception("Unable to suspend capture");
    }
    static synchronized void clearForOwner(Context context,String owner) throws Exception {
        requireOwner(context,owner);
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        JSONObject since=new JSONObject();
        for(String pkg:config.getStringSet("packages",java.util.Collections.emptySet()))since.put(pkg,System.currentTimeMillis());
        if(!config.edit().putString("notificationSince",since.toString()).commit())throw new Exception("Unable to advance notification capture boundary");
        clear(context);
    }
    static synchronized void clear(Context context) {
        if(!context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).edit().clear().commit())throw new IllegalStateException("Unable to clear encrypted capture");
    }
}
