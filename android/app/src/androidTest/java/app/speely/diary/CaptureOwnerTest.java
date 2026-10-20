package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Actual encrypted Android inbox, including delayed cross-account deletion. */
@RunWith(AndroidJUnit4.class)
public class CaptureOwnerTest {
    private interface Operation {void run() throws Exception;}
    private void rejected(Operation operation) throws Exception {
        try {operation.run();fail("Cross-account mutation accepted");}
        catch(Exception expected){assertEquals("Owner changed",expected.getMessage());}
    }
    @Test public void deletionRequiresCurrentOwnerUnderStorageLock() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue("dedicated emulator only",Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=UUID.randomUUID().toString(),other=UUID.randomUUID().toString();
        try {
            synchronized(CaptureStore.class){
                CaptureStore.clear(context);
                assertTrue(config.edit().clear().putBoolean("enabled",true).putBoolean("autoRead",true).putString("autoReadDisclosure",CaptureStore.AUTO_READ_DISCLOSURE).putString("ownerId",owner).commit());
            }
            CaptureStore.enqueue(context,owner,"sms","owner-test-one","승인 9,000원 SYNTHETIC_OWNER_TEST");
            CaptureStore.enqueue(context,owner,"sms","owner-test-two","승인 5,000원 SYNTHETIC_OWNER_TEST");
            String id=CaptureStore.readForOwner(context,owner).getJSONObject(0).getString("id");
            String sealed=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
            for(String invalid:new String[]{null,"",other}){
                CaptureStore.suspendForOwner(context,invalid);
                assertTrue(config.getBoolean("enabled",false));
                assertTrue(config.getBoolean("autoRead",false));
                rejected(()->CaptureStore.acknowledge(context,invalid,id));
                rejected(()->CaptureStore.clearForOwner(context,invalid));
                assertEquals("Rejected calls must not rewrite storage",sealed,context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue",""));
            }
            CaptureStore.acknowledge(context,owner,id);
            CaptureStore.acknowledge(context,owner,id); // repeated acknowledgement is harmless
            assertEquals(1,CaptureStore.readForOwner(context,owner).length());

            CountDownLatch started=new CountDownLatch(1),finished=new CountDownLatch(1);
            AtomicReference<Throwable> failure=new AtomicReference<>();
            String remaining=CaptureStore.readForOwner(context,owner).getJSONObject(0).getString("id");
            synchronized(CaptureStore.class){
                new Thread(()->{started.countDown();try{CaptureStore.suspendForOwner(context,owner);rejected(()->CaptureStore.acknowledge(context,owner,remaining));}catch(Throwable e){failure.set(e);}finally{finished.countDown();}}).start();
                assertTrue(started.await(5,TimeUnit.SECONDS));
                // Same lock/order as configure(): switch account and clear its old inbox.
                assertTrue(config.edit().putString("ownerId",other).commit());
                CaptureStore.clear(context);
                CaptureStore.enqueue(context,other,"sms","new-owner","승인 7,000원 SYNTHETIC_NEW_OWNER");
            }
            assertTrue(finished.await(10,TimeUnit.SECONDS));
            if(failure.get()!=null)throw new AssertionError(failure.get());
            assertTrue("Delayed old-owner suspension must not disable the new owner",config.getBoolean("enabled",false));
            assertTrue(config.getBoolean("autoRead",false));
            String otherId=CaptureStore.readForOwner(context,other).getJSONObject(0).getString("id");
            rejected(()->CaptureStore.acknowledge(context,owner,otherId));
            rejected(()->CaptureStore.clearForOwner(context,owner));
            assertEquals(0,CaptureStore.readForOwner(context,owner).length());
            assertEquals(1,CaptureStore.readForOwner(context,other).length());
            String beforeSuspend=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
            CaptureStore.suspendForOwner(context,other);
            CaptureStore.suspendForOwner(context,other);
            assertFalse(config.getBoolean("enabled",true));
            assertFalse(config.getBoolean("autoRead",true));
            CaptureStore.enqueue(context,other,"sms","after-suspend","승인 1,000원 SYNTHETIC_AFTER_SUSPEND");
            assertEquals("Suspension must preserve the sealed inbox and reject new collection",beforeSuspend,context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue",""));
            assertEquals(1,CaptureStore.readForOwner(context,other).length());
            CaptureStore.clearForOwner(context,other);
            assertEquals(0,CaptureStore.readForOwner(context,other).length());
        }finally{synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(context);}}
    }
}
