package app.speely.diary;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Bounded, serial device-storage work. This is not a durable job queue. */
final class CaptureWorkQueue implements AutoCloseable {
    private final ThreadPoolExecutor executor;

    CaptureWorkQueue(int capacity) {
        executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(capacity), task -> {
                Thread thread = new Thread(task, "speely-notification");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());
        executor.allowCoreThreadTimeOut(true);
    }

    boolean submit(Runnable task) {
        try { executor.execute(task); return true; }
        catch (RejectedExecutionException rejected) { return false; }
    }

    @Override public void close() { executor.shutdown(); }
    boolean awaitTermination(long timeout, TimeUnit unit) throws InterruptedException {
        return executor.awaitTermination(timeout, unit);
    }
}
