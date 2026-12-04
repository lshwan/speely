import { useLocalAccountErasure } from './useLocalAccountErasure';

export function AccountErasureGate({ ownerId, onDone }: { ownerId: string; onDone: () => void }) {
  const { error, retry } = useLocalAccountErasure(ownerId, onDone);

  return (
    <main className="auth-layout">
      <section className="auth-form">
        <h1>계정을 삭제했습니다</h1>
        <p>이 기기의 초안과 등록 대기함을 정리하고 있어요.</p>
        {error && (
          <>
            <p className="error" role="alert">
              {error}
            </p>
            <button className="primary" onClick={retry}>
              기기 자료 삭제 다시 시도
            </button>
          </>
        )}
      </section>
    </main>
  );
}
