/**
 * A won amount cut into equal monthly parts that sum to it exactly. The won that do not divide
 * evenly go to the first month, as Korean card issuers bill them, so later months stay equal.
 */
export function splitIntoMonths(amountWon: number, months: number): number[] {
  const magnitudeWon = Math.abs(amountWon);
  const monthlyWon = Math.floor(magnitudeWon / months);
  const remainderWon = magnitudeWon - monthlyWon * months;
  const sign = amountWon < 0 ? -1 : 1;

  return Array.from({ length: months }, (_, i) => {
    const partWon = i === 0 ? monthlyWon + remainderWon : monthlyWon;
    return partWon === 0 ? 0 : sign * partWon;
  });
}

/** The day an instalment counts on: the purchase's day of month, or that month's last day. */
export function installmentDate(purchaseDate: string, monthOffset: number): string {
  const [year, month, day] = purchaseDate.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + monthOffset, 1));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, targetMonth - 1, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}
