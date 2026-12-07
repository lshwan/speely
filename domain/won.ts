/** An integer won amount as the screens show it: grouped digits and 원. */
export function wonText(amountWon: number): string {
  return `${amountWon.toLocaleString('ko-KR')}원`;
}
