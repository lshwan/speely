import type { Dashboard, Widget } from './contracts';

export function newWidget(kind: Widget['kind'], title: string, color = '#ffffff'): Widget {
  return {
    id: crypto.randomUUID(),
    kind,
    title,
    query: { period: 'this-month', ownerId: null, category: null, merchant: null },
    width: kind === 'calendar' || kind === 'receipt' ? 'full' : 'half',
    color,
    rotation: 0,
    content: '',
    budget: kind === 'gauge' ? 1000000 : null,
  };
}

export function template(theme: Dashboard['theme']): Dashboard {
  const total = newWidget('total', '이번 달, 우리의 소비', '#f0e9db');
  const note = newWidget('note', '이번 달의 작은 약속', '#f4e5b4');

  note.content = '꼭 필요한 것에, 기분 좋은 소비.\n작은 기록부터 함께 시작해요.';
  note.rotation = -2;

  return {
    version: 1,
    title: '우리의 소비 다이어리',
    theme,
    font: 'sans',
    widgets: [
      total,
      note,
      newWidget('calendar', '하루하루 쌓이는 기록'),
      newWidget('bars', '어디에 썼을까?', '#e7eee5'),
      newWidget('receipt', '최근 소비 영수증'),
    ],
  };
}
