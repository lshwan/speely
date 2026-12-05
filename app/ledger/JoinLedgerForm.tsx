/** Joins with a pasted code; a refusal shows beside the button, cleared while each attempt runs. */
export function JoinLedgerForm({
  pending,
  refusal,
  onJoin,
}: {
  pending: boolean;
  refusal: string | null;
  onJoin: (token: string) => void;
}) {
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        const token = new FormData(event.currentTarget).get('token');
        if (typeof token === 'string') onJoin(token);
      }}
    >
      <label>
        초대 코드
        <input
          name="token"
          required
          minLength={20}
          maxLength={100}
          placeholder="초대 코드를 붙여넣으세요"
        />
      </label>
      <button className="primary" disabled={pending}>
        함께 쓰기 시작
      </button>
      {refusal && (
        <p className="error join-refusal" role="alert">
          {refusal}
        </p>
      )}
    </form>
  );
}
