package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class SmsSelectionTest {
    @Test public void delayedSmsHonorsDeselectionAndOldFailureCannotMarkNewOwner() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=UUID.randomUUID().toString(),other=UUID.randomUUID().toString(),sender="0212345678";
        CountDownLatch started=new CountDownLatch(1),finished=new CountDownLatch(1);
        AtomicReference<Throwable> failure=new AtomicReference<>();
        try{
            synchronized(CaptureStore.class){
                CaptureStore.clear(context);
                assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putStringSet("senders",Collections.singleton(sender)).commit());
                new Thread(()->{started.countDown();try{SmsCaptureReceiver.enqueueSelectedSender(context,owner,sender,1,"승인 9,000원 SYNTHETIC_SMS_SELECTION");}catch(Throwable e){failure.set(e);}finally{finished.countDown();}}).start();
                assertTrue(started.await(5,TimeUnit.SECONDS));
                assertTrue(config.edit().putStringSet("senders",Collections.emptySet()).commit());
            }
            assertTrue(finished.await(10,TimeUnit.SECONDS));if(failure.get()!=null)throw new AssertionError(failure.get());
            assertEquals(0,CaptureStore.readForOwner(context,owner).length());
            synchronized(CaptureStore.class){assertTrue(config.edit().putStringSet("senders",Collections.singleton(sender)).commit());}
            SmsCaptureReceiver.enqueueSelectedSender(context,owner,sender,2,"승인 9,000원 SYNTHETIC_SMS_SELECTION");
            SmsCaptureReceiver.enqueueSelectedSender(context,owner,sender,2,"승인 9,000원 SYNTHETIC_SMS_SELECTION");
            assertEquals(1,CaptureStore.readForOwner(context,owner).length());
            assertFalse(context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","").contains("SYNTHETIC_SMS_SELECTION"));
            synchronized(CaptureStore.class){assertTrue(config.edit().putString("ownerId",other).putBoolean("captureError",false).commit());CaptureStore.clear(context);}
            SmsCaptureReceiver.enqueueSelectedSender(context,owner,sender,3,"승인 9,000원 SYNTHETIC_SMS_SELECTION");
            SmsCaptureReceiver.markFailure(config,owner);
            assertEquals(0,CaptureStore.readForOwner(context,other).length());assertFalse(config.getBoolean("captureError",false));
            SmsCaptureReceiver.markFailure(config,other);assertTrue(config.getBoolean("captureError",false));
        }finally{synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(context);}}
    }
}
