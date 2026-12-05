import type { Dashboard } from './contracts';

export const themeNames: Readonly<Record<Dashboard['theme'], string>> = Object.freeze({
  paper: '종이 위의 일상',
  peach: '복숭아 다이어리',
  sage: '초록의 여유',
  midnight: '조용한 밤',
});

export const fontNames: Readonly<Record<Dashboard['font'], string>> = Object.freeze({
  sans: '단정하게',
  serif: '책처럼',
  hand: '손글씨 느낌',
});
