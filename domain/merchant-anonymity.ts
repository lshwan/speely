/** Person-to-person money movement, including the pay and bank apps that carry it. */
const transferContext =
  /송금|이체|입금|출금|보냄|받음|보내기|받기|더치페이|계좌|용돈|회비|축의금|부조|머니\s*전송|토스|카카오페이|카카오뱅크|네이버페이|페이코|케이뱅크|ATM|transfer|remit/i;

/** What redactIdentifiers leaves behind, and masked or partial numbers it does not catch. */
const identifierTraces =
  /\[(전화번호|식별번호|카드번호|계좌번호|이메일)\]|(?:\d[\s-]?){4,}|\d[*＊xX]{2,}|[*＊]{2,}\d/;

/** Statements mask person names as 홍*동, 김○○ or 이**. */
const maskedName = /[가-힣][*＊○●◯xX]{1,2}[가-힣]?(?![가-힣])/;

const compoundSurnames = ['남궁', '제갈', '선우', '황보', '독고', '사공', '서문', '동방'];

const surnames = new Set(
  '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부'.split(
    '',
  ),
);

const businessWords =
  /점$|마트|상회|약국|의원|병원|식당|카페|커피|주유소|택시|버스|철도|통신|보험|페이$|몰$|샵$|스토어|센터/;

/** Honorifics, particles and family words that follow a name: 김민수님께, 김민수에게, 김민수엄마. */
const nameSuffix = /(님|씨|고객|께|에게|한테|엄마|아빠)+$/;

const tokenSeparators = /[\s()[\]{}<>/·,.:;'"|_-]+/;

/** A short Hangul word with a person suffix (수빈엄마), or 2–3 syllables opening with a surname (3–4 with a compound surname). */
function looksLikePersonName(token: string): boolean {
  const name = token.replace(nameSuffix, '');
  if (name !== token && /^[가-힣]{1,3}$/.test(name)) return true;
  if (!/^[가-힣]{2,4}$/.test(name) || businessWords.test(name)) return false;
  if (compoundSurnames.some(surname => name.startsWith(surname))) return name.length >= 3;
  return name.length <= 3 && surnames.has(name.charAt(0));
}

/**
 * Whether a merchant string may point at a private person rather than a business:
 * a transfer, a name anywhere in it, or a number fragment. Known public business names are
 * never flagged; short businesses that read like a name are dropped on purpose.
 */
export function isPersonIdentifying(
  merchant: string,
  knownBusinesses: ReadonlySet<string>,
): boolean {
  const trimmed = merchant.trim();
  if (knownBusinesses.has(trimmed)) return false;
  return (
    transferContext.test(trimmed) ||
    identifierTraces.test(trimmed) ||
    maskedName.test(trimmed) ||
    trimmed.split(tokenSeparators).some(looksLikePersonName)
  );
}
