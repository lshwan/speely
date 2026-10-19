// This only chooses a generation constraint, never extracts a date or transaction.
// A possible explicit year permits the original grammar. Exact source evidence
// still has to pass validation; numbers and unrelated dates are not trusted facts.
export function hasYearPrefix(raw:string){
  return /(?:^|[^0-9])[0-9]{4}\s*(?:[-/.,]|년|\s+[0-9]{1,2}\s+[0-9]{1,2}(?![0-9]))/.test(raw);
}
