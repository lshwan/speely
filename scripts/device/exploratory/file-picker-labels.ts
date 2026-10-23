import { screenLabels } from './android-readings';

export const filePickerPackages: ReadonlySet<string> = new Set([
  'com.android.documentsui',
  'com.google.android.documentsui',
]);

/**
 * The picker's own words while it shows the session's folder, English and Korean. Anything else on screen
 * (a recent file, a drive root, the account's email) may be the owner's; the list grows only by review.
 */
const pickerChromeLabels: ReadonlySet<string> = new Set([
  'speely-test-files',
  'Download',
  'Downloads',
  'Files',
  'Name',
  'Size',
  'Type',
  'Modified',
  'Date modified',
  'Sort by',
  'Search',
  'More options',
  'Show roots',
  'Navigate up',
  'List view',
  'Grid view',
  'Open',
  'Select',
  'Cancel',
  'Today',
  'Yesterday',
  '다운로드',
  '파일',
  '이름',
  '크기',
  '유형',
  '수정한 날짜',
  '수정 날짜',
  '정렬 기준',
  '검색',
  '옵션 더보기',
  '추가 옵션',
  '루트 표시',
  '위로 이동',
  '목록 보기',
  '그리드 보기',
  '열기',
  '선택',
  '취소',
  '오늘',
  '어제',
]);

/** Sizes, times, dates and counts the picker prints beside a file: they name nothing of the owner's. */
const pickerMetadataPatterns: ReadonlyArray<RegExp> = Object.freeze([
  /^\d+(?:[.,]\d+)?\s?(?:B|bytes?|KB|kB|MB|GB|바이트)$/i,
  /^(?:오전|오후)\s?\d{1,2}:\d{2}$/,
  /^\d{1,2}:\d{2}(?:\s?[AP]M)?$/i,
  /^\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\.?$/,
  /^(?:\d{4}년\s?)?\d{1,2}월\s?\d{1,2}일$/,
  /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{1,2}(?:,\s\d{4})?$/,
  /^\d{1,2}\/\d{1,2}\/\d{2,4}$/,
  /^\d+\s?(?:items?|개 항목|개)$/,
]);

// A row's description joins its name, size and date; each part is judged on its own.
const labelPartSeparator = /\s*[,·•|]\s*/;

function isSessionFolderLabelPart(part: string, fixtureNames: ReadonlySet<string>): boolean {
  return (
    fixtureNames.has(part) ||
    pickerChromeLabels.has(part) ||
    pickerMetadataPatterns.some(pattern => pattern.test(part))
  );
}

/**
 * How many of the picker's labels in a `uiautomator dump` are not the session folder's: its fixture names,
 * the picker's own words, or file metadata. Zero means the picker shows nothing but the session's folder.
 */
export function pickerLabelsOutsideSessionFolder(
  uiDumpXml: string,
  fixtureNames: ReadonlySet<string>,
): number {
  return screenLabels(uiDumpXml, filePickerPackages).filter(
    label =>
      !label
        .trim()
        .split(labelPartSeparator)
        .every(part => part === '' || isSessionFolderLabelPart(part, fixtureNames)),
  ).length;
}
