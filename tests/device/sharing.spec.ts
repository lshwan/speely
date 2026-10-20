import {expect} from '@playwright/test';
import {openSettings,openTab,signUp,syntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {expectDiaryTotal,recordManually,transactionRow,wonText} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';
import {createInvite,selectSharedLedgerOnWeb,submitInvite,webAccountSummary} from './helpers/sharing-screens';

// Sharing between two synthetic accounts: one on the phone, one on the web.

/** Switch the phone to the ledger it is not showing; it belongs to two. */
async function selectOtherLedgerOnPhone(device:Device):Promise<void>{
  const select=device.page().getByRole('combobox',{name:'모바일 가계부 선택',exact:true});
  const current=await select.inputValue();
  const values=await select.locator('option').evaluateAll(options=>options.map(option=>option instanceof HTMLOptionElement?option.value:''));
  const other=values.find(value=>value&&value!==current);
  if(!other)throw new Error('the phone belongs to one ledger only');
  await select.selectOption(other);
}

test('shares the phone\'s ledger with a web account: exact shared totals, names, people and shared categories',async({onPhone,onWeb,phone})=>{
  const owner=syntheticAccount('공유 주인');
  const partner=syntheticAccount('공유 짝꿍');
  await signUp(onPhone,owner);
  await recordManually(onPhone,{merchant:'공유 장보기',issuer:'주인카드',amountWon:21000,category:'장보기'});
  const token=await createInvite(onPhone);

  await signUp(onWeb,partner);
  await submitInvite(onWeb,token);
  await expect(onWeb.page().getByRole('status').filter({hasText:'참여했어요. 왼쪽에서 가계부를 선택하세요.'})).toBeVisible();
  await selectSharedLedgerOnWeb(onWeb);
  await expectDiaryTotal(onWeb,21000);
  await recordManually(onWeb,{merchant:'공유 카페',issuer:'짝꿍카드',amountWon:6500,category:'카페'});
  await expectDiaryTotal(onWeb,27500);

  // An invite works once.
  await submitInvite(onWeb,token);
  await expect(onWeb.page().getByRole('alert').filter({hasText:'만료되었거나 사용한 초대입니다.'})).toBeVisible();

  await phone.relaunch();
  await expectDiaryTotal(onPhone,27500);
  await openTab(onPhone,'함께 쓰기');
  await expect(onPhone.page().locator('.member-row').filter({hasText:partner.name})).toContainText('함께 기록 중');
  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'공유 카페')).toContainText(`${partner.name} 기록`);

  // The owner says the partner spent it; the partner sees that on the web.
  const ownerRow=transactionRow(onPhone.page(),'공유 장보기');
  await onPhone.press(ownerRow.getByLabel('공유 장보기 사람 정보 수정',{exact:true}));
  await ownerRow.getByRole('combobox',{name:'공유 장보기 실제 소비자',exact:true}).selectOption({label:partner.name});
  await onPhone.press(ownerRow.getByRole('button',{name:'사람 정보 저장',exact:true}));
  await expect(onPhone.page().getByRole('status').filter({hasText:'사람 정보를 저장했어요.'})).toBeVisible();

  await openSettings(onPhone);
  const categories=onPhone.page().locator('section').filter({has:onPhone.page().getByRole('heading',{name:'함께 쓰는 카테고리',exact:true})});
  await categories.getByLabel('카테고리 이름',{exact:true}).fill('공동 생활비');
  await onPhone.press(categories.getByRole('button',{name:'공통 카테고리 추가',exact:true}));
  await expect(categories.getByRole('textbox',{name:'공동 생활비 이름',exact:true})).toBeVisible();

  await onWeb.page().reload();
  await openTab(onWeb,'소비 내역');
  await expect(transactionRow(onWeb.page(),'공유 장보기')).toContainText(`소비: ${partner.name}`);
  await recordManually(onWeb,{merchant:'공유 관리비',issuer:'짝꿍카드',amountWon:88000,category:'공동 생활비'});

  await phone.relaunch();
  await expectDiaryTotal(onPhone,115500);
  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'공유 관리비').locator('.category-tag')).toHaveText('공동 생활비');
});

test('a cancelled invite is refused, and the phone joins a web account\'s ledger and switches between ledgers',async({onPhone,onWeb})=>{
  const host=syntheticAccount('초대한 웹');
  const guest=syntheticAccount('초대받은 폰');
  await signUp(onWeb,host);
  await recordManually(onWeb,{merchant:'웹 가계부 서점',issuer:'웹카드',amountWon:17000,category:'문화'});

  const cancelled=await createInvite(onWeb);
  await onWeb.press(onWeb.page().getByRole('button',{name:'초대 코드 취소',exact:true}));
  await expect(onWeb.page().getByRole('status').filter({hasText:'초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.'})).toBeVisible();

  await signUp(onPhone,guest);
  await recordManually(onPhone,{merchant:'폰 가계부 약국',issuer:'폰카드',amountWon:4200,category:'의료'});
  await submitInvite(onPhone,cancelled);
  await expect(onPhone.page().getByRole('alert').filter({hasText:'만료되었거나 사용한 초대입니다.'})).toBeVisible();
  await onPhone.press(onPhone.page().getByRole('button',{name:'오류 닫기',exact:true}));

  await submitInvite(onPhone,await createInvite(onWeb));
  await expect(onPhone.page().getByRole('status').filter({hasText:'참여했어요.'})).toBeVisible();

  await selectOtherLedgerOnPhone(onPhone);
  await expectDiaryTotal(onPhone,17000);
  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'웹 가계부 서점')).toContainText(`${host.name} 기록`);

  await selectOtherLedgerOnPhone(onPhone);
  await expectDiaryTotal(onPhone,4200);
});

test('filters the diary total by recorder, spender, merchant and dates across the shared ledger, and keeps the filters',async({onPhone,onWeb,phone})=>{
  const owner=syntheticAccount('필터 주인');
  const partner=syntheticAccount('필터 짝꿍');
  await signUp(onPhone,owner);
  await recordManually(onPhone,{merchant:'주인 카페',issuer:'주인카드',amountWon:3000,date:'2026-09-08',category:'카페'});
  const token=await createInvite(onPhone);

  await signUp(onWeb,partner);
  await submitInvite(onWeb,token);
  await expect(onWeb.page().getByRole('status').filter({hasText:'참여했어요.'})).toBeVisible();
  await selectSharedLedgerOnWeb(onWeb);
  const partnerId=(await webAccountSummary(onWeb)).user.id;
  await recordManually(onWeb,{merchant:'공유카페',issuer:'짝꿍카드',amountWon:9000,date:'2026-09-08',category:'카페'});
  await recordManually(onWeb,{merchant:'공유마트',issuer:'짝꿍카드',amountWon:12000,date:'2026-09-08',category:'장보기'});
  await recordManually(onWeb,{merchant:'공유카페',issuer:'짝꿍카드',amountWon:5000,date:'2026-09-07',category:'카페'});

  await phone.relaunch();
  const page=onPhone.page();
  const total=page.locator('.widget-total .big-money');
  await openTab(onPhone,'나의 다이어리');
  await onPhone.press(page.getByRole('button',{name:'다이어리 꾸미기',exact:true}));
  await onPhone.press(page.locator('.widget-total').getByRole('button',{name:'이번 달, 우리의 소비 편집',exact:true}));
  const inspector=page.locator('.inspector');
  await inspector.getByRole('combobox',{name:'소비 기간',exact:true}).selectOption('all');
  await expect(total).toHaveText(wonText(29000));
  await inspector.getByRole('combobox',{name:'조회할 실제 소비자',exact:true}).selectOption(partnerId);
  await expect(total).toHaveText(wonText(26000));
  await inspector.getByRole('combobox',{name:'조회할 실제 소비자',exact:true}).selectOption('');
  await inspector.getByRole('combobox',{name:'기록한 사람',exact:true}).selectOption(partnerId);
  await expect(total).toHaveText(wonText(26000));
  await inspector.getByLabel('가맹점에 포함된 말',{exact:true}).fill('공유카페');
  await expect(total).toHaveText(wonText(14000));
  await inspector.getByRole('combobox',{name:'소비 기간',exact:true}).selectOption('custom');
  // A broad end date first, so the start date is never after it.
  await inspector.getByLabel('종료일',{exact:true}).fill('2099-12-31');
  await inspector.getByLabel('시작일',{exact:true}).fill('2026-09-08');
  await inspector.getByLabel('종료일',{exact:true}).fill('2026-09-08');
  await expect(total).toHaveText(wonText(9000));
  await onPhone.press(inspector.getByRole('button',{name:'요소 편집 닫기',exact:true}));
  await onPhone.press(page.getByRole('button',{name:'변경 저장',exact:true}));
  await expect(page.getByRole('status').filter({hasText:'다이어리를 저장했어요.'})).toBeVisible();

  await phone.relaunch();
  await openTab(onPhone,'나의 다이어리');
  await expect(onPhone.page().locator('.widget-total .big-money')).toHaveText(wonText(9000));
});
