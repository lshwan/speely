package app.speely.diary;

import org.junit.Test;
import static org.junit.Assert.*;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class CaptureWorkQueueTest {
    @Test public void burstIsBoundedSerialAndDoesNotRunRejectedWork() throws Exception {
        CaptureWorkQueue queue=new CaptureWorkQueue(2);
        CountDownLatch started=new CountDownLatch(1), release=new CountDownLatch(1);
        List<Integer> completed=Collections.synchronizedList(new ArrayList<>());
        try {
            assertTrue(queue.submit(()->{
                started.countDown();
                try { if(!release.await(5,TimeUnit.SECONDS))throw new AssertionError("release timed out"); }
                catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw new AssertionError(interrupted);}
                completed.add(1);
            }));
            assertTrue(started.await(5,TimeUnit.SECONDS));
            assertTrue(queue.submit(()->completed.add(2)));
            assertTrue(queue.submit(()->completed.add(3)));
            assertFalse(queue.submit(()->completed.add(4)));
            assertTrue(completed.isEmpty()); // no second worker bypasses the blocked first job
        } finally {release.countDown();queue.close();}
        assertTrue(queue.awaitTermination(5,TimeUnit.SECONDS));
        assertEquals(java.util.Arrays.asList(1,2,3),completed);
        assertFalse(queue.submit(()->completed.add(5)));
    }
}
