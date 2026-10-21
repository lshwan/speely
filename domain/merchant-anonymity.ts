const transferKeywords =
  /송금|이체|입금|출금|보냄|받음|보내기|받기|더치페이|계좌|용돈|머니\s*전송|transfer|remit/i;

/** What redactIdentifiers leaves behind, and masked or partial numbers it does not catch. */
const identifierTraces =
  /\[(전화번호|식별번호|카드번호|이메일)\]|(?:\d[\s-]?){4,}|\d[*＊xX]{2,}|[*＊]{2,}\d/;

/** Statements mask person names as 홍*동, 김○○ or 이**. */
const maskedName = /[가-힣][*＊○●◯xX]{1,2}[가-힣]?(?![가-힣])/;

const compoundSurnames = ['남궁', '제갈', '선우', '황보', '독고', '사공', '서문', '동방'];

const surnames = new Set(
  '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부'.split(
    '',
  ),
);

const businessWords =
  /점$|마트|상회|약국|의원|병원|식당|카페|커피|편의점|주유소|택시|버스|철도|통신|보험|페이$|몰$|샵$|스토어|센터|\(주\)|㈜/;

const honorific = /\s*(님|씨|고객)$/;

/** A bare 2–3 syllable Hangul string that opens with a surname (2–4 with a compound surname). */
function looksLikePersonName(merchant: string): boolean {
  const name = merchant.replace(honorific, '').replace(/\s+/g, '');
  if (!/^[가-힣]{2,4}$/.test(name) || businessWords.test(name)) return false;
  if (compoundSurnames.some(surname => name.startsWith(surname))) return true;
  return name.length <= 3 && surnames.has(name.charAt(0));
}

/**
 * Whether a merchant string may point at a private person rather than a business:
 * a transfer, a name or a number fragment. Known public business names are never flagged.
 */
export function isPersonIdentifying(
  merchant: string,
  knownBusinesses: ReadonlySet<string>,
): boolean {
  const trimmed = merchant.trim();
  if (knownBusinesses.has(trimmed)) return false;
  return (
    transferKeywords.test(trimmed) ||
    identifierTraces.test(trimmed) ||
    maskedName.test(trimmed) ||
    looksLikePersonName(trimmed)
  );
}
