import {expect,type Locator} from '@playwright/test';
import {openTab,signIn,signUp,syntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {dismissNotice,recordManually,wonText} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';

// The diary dashboard: widgets with exact totals, decorating and saving, encrypted design drafts and save conflicts.

type Theme='paper'|'peach'|'sage'|'midnight';

async function startEditing(device:Device):Promise<void>{
  await openTab(device,'나의 다이어리');
  await dismissNotice(device);
  // The editor stays open after a save.
  const closeEditor=device.page().getByRole('button',{name:'편집 닫기',exact:true});
  if(!await closeEditor.isVisible())await device.press(device.page().getByRole('button',{name:'다이어리 꾸미기',exact:true}));
  await expect(closeEditor).toBeVisible();
}

async function chooseTheme(device:Device,theme:Theme):Promise<void>{
  await device.page().getByRole('combobox',{name:'테마',exact:true}).selectOption(theme);
}

/** Press the heading's save button and wait for the save notice. */
async function saveDiary(device:Device):Promise<void>{
  const page=device.page();
  await device.press(page.getByRole('button',{name:/^(변경 저장|저장하기)$/}));
  await expect(page.getByRole('status').filter({hasText:'다이어리를 저장했어요.'})).toBeVisible();
}

function themeOf(device:Device):Locator{
  return device.page().locator('.app');
}

/** Add a widget from the toolbar, name it and fill its own field in the inspector, then close the inspector. */
async function addWidget(device:Device,{kind,title,field}:{kind:string;title:string;field:{label:string;value:string}}):Promise<void>{
  const page=device.page();
  await page.getByRole('combobox',{name:'요소 추가',exact:true}).selectOption({label:kind});
  // New widgets start as 새로운 기록.
  await device.press(page.getByRole('button',{name:'새로운 기록 편집',exact:true}).last());
  const inspector=page.locator('.inspector');
  await inspector.getByLabel('제목',{exact:true}).fill(title);
  await inspector.getByLabel(field.label,{exact:true}).fill(field.value);
  // On the phone the inspector is a sheet over the lower diary.
  await device.press(inspector.getByRole('button',{name:'요소 편집 닫기',exact:true}));
}

function widget(device:Device,title:string):Locator{
  const page=device.page();
  return page.locator('.widget').filter({has:page.getByRole('heading',{name:title,exact:true})});
}

test('widgets show exact totals, and a decorated diary saves and looks the same after a restart and on the web',async({onPhone,onWeb,phone})=>{
  const account=syntheticAccount('다이어리 꾸미기');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'다이어리 꽃집',issuer:'시험카드',amountWon:30000,category:'쇼핑'});
  await recordManually(onPhone,{merchant:'다이어리 국밥',issuer:'시험카드',amountWon:9500,category:'식비'});

  await openTab(onPhone,'나의 다이어리');
  await expect(widget(onPhone,'이번 달, 우리의 소비').locator('.big-money')).toHaveText(wonText(39500));
  await expect(widget(onPhone,'최근 소비 영수증').locator('.receipt-total')).toContainText(wonText(39500));
  await expect(widget(onPhone,'최근 소비 영수증').locator('.receipt-row').filter({hasText:'다이어리 꽃집'})).toContainText(wonText(30000));
  await expect(widget(onPhone,'어디에 썼을까?').locator('.bar-label').filter({hasText:'쇼핑'})).toContainText(wonText(30000));

  await startEditing(onPhone);
  await chooseTheme(onPhone,'peach');
  await onPhone.page().getByRole('combobox',{name:'글꼴',exact:true}).selectOption('hand');
  await addWidget(onPhone,{kind:'메모',title:'여행 메모',field:{label:'내용',value:'다음 달 여행 준비'}});
  await addWidget(onPhone,{kind:'예산',title:'이번 달 예산',field:{label:'예산',value:'120000'}});
  await onPhone.press(onPhone.page().getByRole('button',{name:'하루하루 쌓이는 기록 삭제',exact:true}));
  await saveDiary(onPhone);

  const expectDecorated=async(device:Device)=>{
    await expect(themeOf(device)).toHaveClass(/theme-peach/);
    await expect(device.page().locator('.diary-grid').first()).toHaveClass(/font-hand/);
    await expect(widget(device,'여행 메모')).toContainText('다음 달 여행 준비');
    await expect(widget(device,'이번 달 예산')).toContainText(`${wonText(39500)} / ${wonText(120000)}`);
    await expect(widget(device,'하루하루 쌓이는 기록')).toHaveCount(0);
    await expect(device.page().locator('.widget')).toHaveCount(6);
  };

  await phone.relaunch();
  await openTab(onPhone,'나의 다이어리');
  await expectDecorated(onPhone);
  await signIn(onWeb,account);
  await expectDecorated(onWeb);
});

test('keeps an encrypted design draft across an app restart, restores it, and clears it once saved',async({onPhone,phone})=>{
  await signUp(onPhone,syntheticAccount('디자인 초안'));
  await startEditing(onPhone);
  await chooseTheme(onPhone,'midnight');
  const draftPanel=()=>onPhone.page().getByRole('region',{name:'디자인 초안 보관'});
  await onPhone.press(draftPanel().getByRole('button',{name:'디자인 기기에 보관',exact:true}));
  await expect(draftPanel().getByRole('status')).toHaveText('디자인을 이 기기에 암호화해 보관했어요.');

  await phone.relaunch();
  await expect(themeOf(onPhone)).toHaveClass(/theme-paper/);
  await expect(draftPanel()).toContainText('보관한 디자인: 우리의 소비 다이어리');
  await onPhone.press(draftPanel().getByRole('button',{name:'디자인 초안 이어 쓰기',exact:true}));
  await onPhone.press(draftPanel().getByRole('button',{name:'보관한 디자인으로 바꾸기',exact:true}));
  await expect(themeOf(onPhone)).toHaveClass(/theme-midnight/);
  await saveDiary(onPhone);
  await expect(draftPanel().getByRole('status')).toHaveText('서버에 저장된 디자인의 기기 초안을 정리했어요.');

  await phone.relaunch();
  await expect(themeOf(onPhone)).toHaveClass(/theme-midnight/);
  await expect(draftPanel()).toHaveCount(0);
});

test('settles design saves that conflict between the phone and the web either way',async({onPhone,onWeb,phone})=>{
  const account=syntheticAccount('디자인 충돌');
  await signUp(onPhone,account);
  await startEditing(onPhone);
  await saveDiary(onPhone);
  await signIn(onWeb,account);

  await startEditing(onPhone);
  await chooseTheme(onPhone,'peach');
  await saveDiary(onPhone);

  // The web still has the first save, so its save conflicts; it takes the phone's design.
  await startEditing(onWeb);
  await chooseTheme(onWeb,'sage');
  await onWeb.press(onWeb.page().getByRole('button',{name:'변경 저장',exact:true}));
  const webConflict=onWeb.page().getByRole('region',{name:'디자인 저장 충돌'});
  await expect(webConflict.getByRole('heading',{name:'다른 기기에서 디자인을 변경했어요',exact:true})).toBeVisible();
  await onWeb.press(webConflict.getByRole('button',{name:'최신 디자인 사용',exact:true}));
  await expect(onWeb.page().getByRole('status').filter({hasText:'서버의 최신 디자인을 불러왔어요.'})).toBeVisible();
  await expect(themeOf(onWeb)).toHaveClass(/theme-peach/);
  await startEditing(onWeb);
  await onWeb.page().getByRole('combobox',{name:'글꼴',exact:true}).selectOption('serif');
  await saveDiary(onWeb);

  // Now the phone is stale; it keeps its own edit and replaces the web's.
  await startEditing(onPhone);
  await chooseTheme(onPhone,'midnight');
  await onPhone.press(onPhone.page().getByRole('button',{name:'변경 저장',exact:true}));
  const phoneConflict=onPhone.page().getByRole('region',{name:'디자인 저장 충돌'});
  await onPhone.press(phoneConflict.getByRole('button',{name:'현재 편집으로 다시 저장',exact:true}));
  await expect(onPhone.page().getByRole('status').filter({hasText:'다이어리를 저장했어요.'})).toBeVisible();

  await onWeb.page().reload();
  await expect(themeOf(onWeb)).toHaveClass(/theme-midnight/);
  await expect(onWeb.page().locator('.diary-grid').first()).toHaveClass(/font-sans/);
  await phone.relaunch();
  await expect(themeOf(onPhone)).toHaveClass(/theme-midnight/);
});

test('asks Android for dark status and navigation bar icons over the app\'s light canvas',async({onPhone,phone})=>{
  await signUp(onPhone,syntheticAccount('시스템 표시줄'));
  await openTab(onPhone,'나의 다이어리');
  const windows=(await phone.adb.run('shell','dumpsys','window')).stdout;
  const appearance=/mLastAppearance=(.*)/.exec(windows)?.[1]??'';
  expect(appearance.split(' ')).toEqual(expect.arrayContaining(['LIGHT_STATUS_BARS','LIGHT_NAVIGATION_BARS']));
});
