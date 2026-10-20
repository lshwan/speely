import {test,expect,type Page} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {seoulDate} from '../../domain/ledger';
import {e2eDatabasePath,e2eOrigin} from './helpers/e2e-servers';
import {expectLedgerViews,defaultDiaryWidgets,emptyLedgerViews,type ExpectedLedgerViews} from './helpers/ledger-views';
import {joinLedger,newProjectContext,openLedger,registerSyntheticAccount,seedTransactions,selectLedger,signInAgain,syntheticPassword} from './helpers/ledger-accounts';

const today=seoulDate(new Date());
const month=today.slice(0,7);

async function recordManually(page:Page,{merchant,amountWon,category}:{merchant:string;amountWon:number;category:string}){
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('button',{name:'직접 기록',exact:true}).click();
  await page.getByLabel('어디에서',{exact:true}).fill(merchant);
  await page.getByLabel('카드·결제 수단',{exact:true}).fill('시험카드');
  await page.getByLabel('금액',{exact:true}).fill(String(amountWon));
  await page.getByRole('combobox',{name:'카테고리',exact:true}).selectOption(category);
  await page.getByRole('button',{name:'기록 저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function recordRefund(page:Page,{merchant,amountWon,originalId}:{merchant:string;amountWon:number;originalId:string}){
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('button',{name:'직접 기록',exact:true}).click();
  await page.getByLabel('어디에서',{exact:true}).fill(merchant);
  await page.getByLabel('카드·결제 수단',{exact:true}).fill('시험카드');
  await page.getByLabel('금액',{exact:true}).fill(String(amountWon));
  await page.getByRole('combobox',{name:'거래 종류',exact:true}).selectOption('refund');
  await page.getByRole('combobox',{name:'원 결제 연결',exact:true}).selectOption(originalId);
  await page.getByRole('button',{name:'기록 저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function openSettings(page:Page){
  await page.getByRole('button',{name:/^설정( 열기)?$/}).filter({visible:true}).first().click();
}

test('unconfirmed suggestions count in totals and bars, and confirming moves exactly that amount for every device and member',async({page,browser})=>{
  const owner=await registerSyntheticAccount(page.request,'분류 작성자');
  const partnerContext=await newProjectContext(browser);
  const sameAccountContext=await newProjectContext(browser);

  try{
    const partner=await registerSyntheticAccount(partnerContext.request,'분류 가족');
    const group=owner.personalGroupId;
    await joinLedger({request:page.request,account:owner},{request:partnerContext.request,account:partner},group);
    await seedTransactions(page.request,owner,group,[{merchant:'점심식당',amount:12000,category:'식비'},{merchant:'동네카페',amount:4500,category:'카페'}]);
    await openLedger(page,group);
    await recordManually(page,{merchant:'서점',amountWon:8000,category:'문화'});

    // Suggested rows count in every total; the diary's pending figure says how much of it is unconfirmed.
    const suggested:ExpectedLedgerViews={
      transactions:[
        {merchant:'점심식당',amountWon:12000,categoryLabel:'식비',isConfirmed:false},
        {merchant:'동네카페',amountWon:4500,categoryLabel:'카페',isConfirmed:false},
        {merchant:'서점',amountWon:8000,categoryLabel:'문화',isConfirmed:true}
      ],
      review:[{merchant:'점심식당',amountWon:12000,categoryLabel:'식비'},{merchant:'동네카페',amountWon:4500,categoryLabel:'카페'}],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:24500,
        recordCount:3,
        pendingCount:2,
        bars:[{label:'식비',amountWon:12000},{label:'문화',amountWon:8000},{label:'카페',amountWon:4500}],
        receipt:[
          {merchant:'점심식당',date:today,categoryLabel:'식비',amountWon:12000},
          {merchant:'동네카페',date:today,categoryLabel:'카페',amountWon:4500},
          {merchant:'서점',date:today,categoryLabel:'문화',amountWon:8000}
        ],
        dayTotals:{[today]:24500}
      })
    };

    await expectLedgerViews(page,suggested);

    const partnerPage=await partnerContext.newPage();
    await openLedger(partnerPage,group);
    // A member reviews only their own rows, yet the shared total counts the owner's two suggestions.
    await expectLedgerViews(partnerPage,{...suggested,review:[]});

    await page.getByRole('button',{name:/^분류 확인(?: ?\d+)?$/}).click();
    await page.getByRole('button',{name:'동네카페 확인',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('분류를 확인했어요');

    await expectLedgerViews(page,{
      ...suggested,
      transactions:suggested.transactions.map(row=>row.merchant==='동네카페'?{...row,isConfirmed:true}:row),
      review:[{merchant:'점심식당',amountWon:12000,categoryLabel:'식비'}],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:24500,
        recordCount:3,
        pendingCount:1,
        bars:[{label:'식비',amountWon:12000},{label:'문화',amountWon:8000},{label:'카페',amountWon:4500}],
        receipt:[
          {merchant:'점심식당',date:today,categoryLabel:'식비',amountWon:12000},
          {merchant:'동네카페',date:today,categoryLabel:'카페',amountWon:4500},
          {merchant:'서점',date:today,categoryLabel:'문화',amountWon:8000}
        ],
        dayTotals:{[today]:24500}
      })
    });

    await page.getByRole('combobox',{name:'점심식당 분류',exact:true}).selectOption('카페');
    await page.getByRole('button',{name:'점심식당 확인',exact:true}).click();
    await expect(page.getByRole('heading',{name:'모두 확인했어요',exact:true})).toBeVisible();

    const recategorized:ExpectedLedgerViews={
      transactions:[
        {merchant:'점심식당',amountWon:12000,categoryLabel:'카페',isConfirmed:true},
        {merchant:'동네카페',amountWon:4500,categoryLabel:'카페',isConfirmed:true},
        {merchant:'서점',amountWon:8000,categoryLabel:'문화',isConfirmed:true}
      ],
      review:[],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:24500,
        recordCount:3,
        pendingCount:0,
        bars:[{label:'카페',amountWon:16500},{label:'문화',amountWon:8000}],
        receipt:[
          {merchant:'점심식당',date:today,categoryLabel:'카페',amountWon:12000},
          {merchant:'동네카페',date:today,categoryLabel:'카페',amountWon:4500},
          {merchant:'서점',date:today,categoryLabel:'문화',amountWon:8000}
        ],
        dayTotals:{[today]:24500}
      })
    };

    await expectLedgerViews(page,recategorized);
    await page.reload();
    await expectLedgerViews(page,recategorized);

    await signInAgain(sameAccountContext.request,owner);
    const secondDevice=await sameAccountContext.newPage();
    await openLedger(secondDevice,group);
    await expectLedgerViews(secondDevice,recategorized);

    await partnerPage.reload();
    await expectLedgerViews(partnerPage,recategorized);
  }finally{
    await partnerContext.close();
    await sameAccountContext.close();
  }
});

test('a linked refund nets out of every view for the owner and a partner',async({page,browser})=>{
  const owner=await registerSyntheticAccount(page.request,'환불 작성자');
  const partnerContext=await newProjectContext(browser);

  try{
    const partner=await registerSyntheticAccount(partnerContext.request,'환불 가족');
    const group=owner.personalGroupId;
    await joinLedger({request:page.request,account:owner},{request:partnerContext.request,account:partner},group);
    await openLedger(page,group);
    await recordManually(page,{merchant:'환불가게',amountWon:10000,category:'카페'});
    await recordManually(page,{merchant:'옆가게',amountWon:2000,category:'쇼핑'});

    const purchases=await(await page.request.get(`/api/groups/${group}/transactions`)).json();
    const original=purchases.find((row:{merchant:string})=>row.merchant==='환불가게');
    await recordRefund(page,{merchant:'환불가게',amountWon:3000,originalId:original.id});

    const partlyRefunded:ExpectedLedgerViews={
      transactions:[
        {merchant:'환불가게',amountWon:10000,categoryLabel:'카페',isConfirmed:true},
        {merchant:'환불가게',amountWon:-3000,categoryLabel:'카페',isConfirmed:true},
        {merchant:'옆가게',amountWon:2000,categoryLabel:'쇼핑',isConfirmed:true}
      ],
      review:[],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:9000,
        recordCount:3,
        pendingCount:0,
        bars:[{label:'카페',amountWon:7000},{label:'쇼핑',amountWon:2000}],
        receipt:[
          {merchant:'환불가게',date:today,categoryLabel:'카페',amountWon:10000},
          {merchant:'환불가게',date:today,categoryLabel:'카페',amountWon:-3000},
          {merchant:'옆가게',date:today,categoryLabel:'쇼핑',amountWon:2000}
        ],
        dayTotals:{[today]:9000}
      })
    };

    await expectLedgerViews(page,partlyRefunded);

    const partnerPage=await partnerContext.newPage();
    await openLedger(partnerPage,group);
    await expectLedgerViews(partnerPage,partlyRefunded);

    await recordRefund(page,{merchant:'환불가게',amountWon:7000,originalId:original.id});

    // A fully refunded category keeps a zero bar rather than disappearing.
    const fullyRefunded:ExpectedLedgerViews={
      transactions:[...partlyRefunded.transactions,{merchant:'환불가게',amountWon:-7000,categoryLabel:'카페',isConfirmed:true}],
      review:[],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:2000,
        recordCount:4,
        pendingCount:0,
        bars:[{label:'쇼핑',amountWon:2000},{label:'카페',amountWon:0}],
        receipt:[
          {merchant:'환불가게',date:today,categoryLabel:'카페',amountWon:10000},
          {merchant:'환불가게',date:today,categoryLabel:'카페',amountWon:-3000},
          {merchant:'환불가게',date:today,categoryLabel:'카페',amountWon:-7000},
          {merchant:'옆가게',date:today,categoryLabel:'쇼핑',amountWon:2000}
        ],
        dayTotals:{[today]:2000}
      })
    };

    await expectLedgerViews(page,fullyRefunded);
    await partnerPage.reload();
    await expectLedgerViews(partnerPage,fullyRefunded);
  }finally{
    await partnerContext.close();
  }
});

test('renaming, archiving and restoring a shared category relabels the diary without regrouping or changing totals',async({page})=>{
  const owner=await registerSyntheticAccount(page.request,'카테고리 작성자');
  const group=owner.personalGroupId;
  await openLedger(page,group);
  await openSettings(page);
  await page.getByLabel('카테고리 이름',{exact:true}).fill('아이 간식');
  await page.getByRole('combobox',{name:'기본 분류',exact:true}).selectOption('식비');
  const created=page.waitForResponse(response=>response.url().endsWith('/categories')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'공통 카테고리 추가',exact:true}).click();
  const category=await(await created).json();
  await expect(page.getByLabel('아이 간식 이름',{exact:true})).toBeVisible();

  await seedTransactions(page.request,owner,group,[
    {merchant:'학교앞 가게',amount:5500,category:'식비',groupCategoryId:category.id,classification:'confirmed'},
    {merchant:'분식집',amount:3000,category:'식비',classification:'confirmed'},
    {merchant:'문구점',amount:2000,category:'식비',groupCategoryId:category.id}
  ]);

  await page.reload();

  const labelled=(label:string,reviewLabel:string):ExpectedLedgerViews=>({
    transactions:[
      {merchant:'학교앞 가게',amountWon:5500,categoryLabel:label,isConfirmed:true},
      {merchant:'분식집',amountWon:3000,categoryLabel:'식비',isConfirmed:true},
      {merchant:'문구점',amountWon:2000,categoryLabel:label,isConfirmed:false}
    ],
    review:[{merchant:'문구점',amountWon:2000,categoryLabel:reviewLabel}],
    widgets:defaultDiaryWidgets({
      month,
      totalWon:10500,
      recordCount:3,
      pendingCount:1,
      // A shared category is its own bar, apart from the base category it maps to.
      bars:[{label,amountWon:7500},{label:'식비',amountWon:3000}],
      receipt:[
        {merchant:'학교앞 가게',date:today,categoryLabel:label,amountWon:5500},
        {merchant:'분식집',date:today,categoryLabel:'식비',amountWon:3000},
        {merchant:'문구점',date:today,categoryLabel:label,amountWon:2000}
      ],
      dayTotals:{[today]:10500}
    })
  });

  await expectLedgerViews(page,labelled('아이 간식','아이 간식'));

  await page.getByLabel('아이 간식 이름',{exact:true}).fill('학교 간식');
  await page.getByRole('button',{name:'이름 저장',exact:true}).click();
  await expect(page.getByLabel('학교 간식 이름',{exact:true})).toBeVisible();
  await expectLedgerViews(page,labelled('학교 간식','학교 간식'));

  await page.getByRole('button',{name:'보관',exact:true}).click();
  await expect(page.getByRole('button',{name:'다시 사용',exact:true})).toBeVisible();
  await expectLedgerViews(page,labelled('학교 간식','학교 간식 (보관됨)'));
  await page.reload();
  await expectLedgerViews(page,labelled('학교 간식','학교 간식 (보관됨)'));

  await openSettings(page);
  await page.getByRole('button',{name:'다시 사용',exact:true}).click();
  await expect(page.getByRole('button',{name:'보관',exact:true})).toBeVisible();
  await expectLedgerViews(page,labelled('학교 간식','학교 간식'));
});

test('a personal rule confirms only matching imports and deleting it sends new ones back to review',async({page})=>{
  const owner=await registerSyntheticAccount(page.request,'규칙 작성자');
  const group=owner.personalGroupId;
  await openLedger(page,group);
  await openSettings(page);
  await page.getByRole('textbox',{name:'가맹점에 포함된 말',exact:true}).fill('정기주차');
  await page.getByRole('combobox',{name:'분류',exact:true}).selectOption('교통');
  await page.getByRole('button',{name:'분류 규칙 추가',exact:true}).click();
  await expect(page.locator('.rule-row')).toContainText('정기주차');

  await seedTransactions(page.request,owner,group,[{merchant:'정기주차 월권',amount:30000},{merchant:'알수없는가게',amount:1000}]);
  await page.reload();

  await expectLedgerViews(page,{
    transactions:[
      {merchant:'정기주차 월권',amountWon:30000,categoryLabel:'교통',isConfirmed:true},
      {merchant:'알수없는가게',amountWon:1000,categoryLabel:'기타',isConfirmed:false}
    ],
    review:[{merchant:'알수없는가게',amountWon:1000,categoryLabel:'기타'}],
    widgets:defaultDiaryWidgets({
      month,
      totalWon:31000,
      recordCount:2,
      pendingCount:1,
      bars:[{label:'교통',amountWon:30000},{label:'기타',amountWon:1000}],
      receipt:[
        {merchant:'정기주차 월권',date:today,categoryLabel:'교통',amountWon:30000},
        {merchant:'알수없는가게',date:today,categoryLabel:'기타',amountWon:1000}
      ],
      dayTotals:{[today]:31000}
    })
  });

  await openSettings(page);
  await page.locator('.rule-row').getByRole('button',{name:'삭제',exact:true}).click();
  await expect(page.locator('.rule-row')).toHaveCount(0);
  await seedTransactions(page.request,owner,group,[{merchant:'정기주차 추가',amount:2000}]);
  await page.reload();

  await expectLedgerViews(page,{
    transactions:[
      {merchant:'정기주차 월권',amountWon:30000,categoryLabel:'교통',isConfirmed:true},
      {merchant:'알수없는가게',amountWon:1000,categoryLabel:'기타',isConfirmed:false},
      {merchant:'정기주차 추가',amountWon:2000,categoryLabel:'기타',isConfirmed:false}
    ],
    review:[{merchant:'알수없는가게',amountWon:1000,categoryLabel:'기타'},{merchant:'정기주차 추가',amountWon:2000,categoryLabel:'기타'}],
    widgets:defaultDiaryWidgets({
      month,
      totalWon:33000,
      recordCount:3,
      pendingCount:2,
      bars:[{label:'교통',amountWon:30000},{label:'기타',amountWon:3000}],
      receipt:[
        {merchant:'정기주차 월권',date:today,categoryLabel:'교통',amountWon:30000},
        {merchant:'알수없는가게',date:today,categoryLabel:'기타',amountWon:1000},
        {merchant:'정기주차 추가',date:today,categoryLabel:'기타',amountWon:2000}
      ],
      dayTotals:{[today]:33000}
    })
  });
});

test('switching ledgers leaves no rows, totals or review count from the other ledger',async({page,browser})=>{
  const member=await registerSyntheticAccount(page.request,'두 가계부 사용자');
  const ownerContext=await newProjectContext(browser);

  try{
    const owner=await registerSyntheticAccount(ownerContext.request,'다른 가계부 주인');
    const sharedGroup=owner.personalGroupId;
    await joinLedger({request:ownerContext.request,account:owner},{request:page.request,account:member},sharedGroup);
    await seedTransactions(page.request,member,member.personalGroupId,[{merchant:'내 장보기',amount:10000,category:'장보기',classification:'confirmed'},{merchant:'내 대기',amount:2000}]);
    await seedTransactions(ownerContext.request,owner,sharedGroup,[{merchant:'공유 택시',amount:7000,category:'교통'}]);

    const personal:ExpectedLedgerViews={
      transactions:[
        {merchant:'내 장보기',amountWon:10000,categoryLabel:'장보기',isConfirmed:true},
        {merchant:'내 대기',amountWon:2000,categoryLabel:'기타',isConfirmed:false}
      ],
      review:[{merchant:'내 대기',amountWon:2000,categoryLabel:'기타'}],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:12000,
        recordCount:2,
        pendingCount:1,
        bars:[{label:'장보기',amountWon:10000},{label:'기타',amountWon:2000}],
        receipt:[
          {merchant:'내 장보기',date:today,categoryLabel:'장보기',amountWon:10000},
          {merchant:'내 대기',date:today,categoryLabel:'기타',amountWon:2000}
        ],
        dayTotals:{[today]:12000}
      })
    };

    const shared:ExpectedLedgerViews={
      transactions:[{merchant:'공유 택시',amountWon:7000,categoryLabel:'교통',isConfirmed:false}],
      review:[],
      widgets:defaultDiaryWidgets({
        month,
        totalWon:7000,
        recordCount:1,
        pendingCount:1,
        bars:[{label:'교통',amountWon:7000}],
        receipt:[{merchant:'공유 택시',date:today,categoryLabel:'교통',amountWon:7000}],
        dayTotals:{[today]:7000}
      })
    };

    await openLedger(page,member.personalGroupId);
    await expectLedgerViews(page,personal);
    await selectLedger(page,sharedGroup);
    await expectLedgerViews(page,shared);
    await page.reload();
    await expectLedgerViews(page,shared);
    await selectLedger(page,member.personalGroupId);
    await expectLedgerViews(page,personal);
  }finally{
    await ownerContext.close();
  }
});

test('a diary month follows Seoul time, not UTC, on both sides of midnight',async({page})=>{
  const owner=await registerSyntheticAccount(page.request,'월 경계 사용자');
  const group=owner.personalGroupId;

  await seedTransactions(page.request,owner,group,[
    {merchant:'11월 마지막 날',amount:5000,category:'카페',date:'2026-11-30',classification:'confirmed'},
    {merchant:'12월 첫날',amount:7000,category:'식비',date:'2026-12-01',classification:'confirmed'}
  ]);

  const rows=[
    {merchant:'11월 마지막 날',amountWon:5000,categoryLabel:'카페',isConfirmed:true},
    {merchant:'12월 첫날',amountWon:7000,categoryLabel:'식비',isConfirmed:true}
  ];

  // 00:30 on December 1st in Seoul is still November 30th in UTC.
  await page.clock.setFixedTime(new Date('2026-11-30T15:30:00Z'));
  await openLedger(page,group);

  await expectLedgerViews(page,{
    transactions:rows,
    review:[],
    widgets:defaultDiaryWidgets({
      month:'2026-12',
      totalWon:7000,
      recordCount:1,
      pendingCount:0,
      bars:[{label:'식비',amountWon:7000}],
      receipt:[{merchant:'12월 첫날',date:'2026-12-01',categoryLabel:'식비',amountWon:7000}],
      dayTotals:{'2026-12-01':7000}
    })
  });

  await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
  await page.getByRole('button',{name:'어디에 썼을까? 편집',exact:true}).click();
  await page.locator('.inspector').getByRole('combobox',{name:'소비 기간',exact:true}).selectOption('last-month');
  await page.locator('.inspector').getByRole('button',{name:'꾸민 다이어리 저장',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('다이어리를 저장했어요');

  const withLastMonthBars=(barsWon:{label:string;amountWon:number}[],thisMonth:{month:string;totalWon:number;receipt:{merchant:string;date:string;categoryLabel:string;amountWon:number}[];dayTotals:Record<string,number>}):ExpectedLedgerViews=>({
    transactions:rows,
    review:[],
    widgets:defaultDiaryWidgets({...thisMonth,recordCount:thisMonth.receipt.length,pendingCount:0,bars:barsWon})
  });

  await expectLedgerViews(page,withLastMonthBars([{label:'카페',amountWon:5000}],{month:'2026-12',totalWon:7000,receipt:[{merchant:'12월 첫날',date:'2026-12-01',categoryLabel:'식비',amountWon:7000}],dayTotals:{'2026-12-01':7000}}));

  // 23:59 on November 30th in Seoul: December has not started, and last month is October.
  await page.clock.setFixedTime(new Date('2026-11-30T14:59:00Z'));
  await page.reload();
  await expectLedgerViews(page,withLastMonthBars([],{month:'2026-11',totalWon:5000,receipt:[{merchant:'11월 마지막 날',date:'2026-11-30',categoryLabel:'카페',amountWon:5000}],dayTotals:{'2026-11-30':5000}}));
});

test('a restored backup shows the same ledger and diary as when it was taken',async({page})=>{
  const {Store}=await import('../../server/store');
  const {createApp}=await import('../../server/app');
  const {createEncryptedBackup,restoreEncryptedBackup}=await import('../../server/backup/backup');

  const owner=await registerSyntheticAccount(page.request,'복원 사용자');
  const group=owner.personalGroupId;
  const seeded=await seedTransactions(page.request,owner,group,[{merchant:'복원마트',amount:15000,category:'장보기',classification:'confirmed'},{merchant:'복원대기',amount:2500}]);
  await seedTransactions(page.request,owner,group,[{merchant:'복원마트',amount:5000,kind:'refund',refundOf:seeded[0].id,classification:'confirmed'}]);
  await openLedger(page,group);

  await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
  await page.getByRole('combobox',{name:'테마',exact:true}).selectOption('midnight');
  await page.getByRole('combobox',{name:'요소 추가',exact:true}).selectOption('gauge');
  await page.getByRole('button',{name:'새로운 기록 편집',exact:true}).click();
  await page.locator('.inspector').getByLabel('예산',{exact:true}).fill('50000');
  await page.locator('.inspector').getByRole('button',{name:'꾸민 다이어리 저장',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('다이어리를 저장했어요');
  await page.getByRole('button',{name:'요소 편집 닫기',exact:true}).click();

  const atBackup:ExpectedLedgerViews={
    transactions:[
      {merchant:'복원마트',amountWon:15000,categoryLabel:'장보기',isConfirmed:true},
      {merchant:'복원마트',amountWon:-5000,categoryLabel:'장보기',isConfirmed:true},
      {merchant:'복원대기',amountWon:2500,categoryLabel:'기타',isConfirmed:false}
    ],
    review:[{merchant:'복원대기',amountWon:2500,categoryLabel:'기타'}],
    widgets:[
      ...defaultDiaryWidgets({
        month,
        totalWon:12500,
        recordCount:3,
        pendingCount:1,
        bars:[{label:'장보기',amountWon:10000},{label:'기타',amountWon:2500}],
        receipt:[
          {merchant:'복원마트',date:today,categoryLabel:'장보기',amountWon:15000},
          {merchant:'복원마트',date:today,categoryLabel:'장보기',amountWon:-5000},
          {merchant:'복원대기',date:today,categoryLabel:'기타',amountWon:2500}
        ],
        dayTotals:{[today]:12500}
      }),
      {kind:'gauge',title:'새로운 기록',spentWon:12500,budgetWon:50000,percent:25}
    ]
  };

  await expectLedgerViews(page,atBackup);

  const key=randomBytes(32);
  const archive=test.info().outputPath('ledger.speely');
  const restoredPath=test.info().outputPath('restored.sqlite');
  await createEncryptedBackup(e2eDatabasePath(),archive,key);
  // A purchase after the backup must not appear in the restored ledger.
  await seedTransactions(page.request,owner,group,[{merchant:'백업 이후',amount:900,classification:'confirmed'}]);
  await restoreEncryptedBackup(archive,restoredPath,key);

  const store=new Store(restoredPath);
  const {app}=await createApp({store,origins:[e2eOrigin()]});

  try{
    const restoredOrigin=await app.listen({port:0,host:'127.0.0.1'});
    await page.route('**/api/**',route=>route.continue({url:route.request().url().replace(e2eOrigin(),restoredOrigin)}));

    // Restoring revokes every session, so the owner signs in again.
    await page.goto('/?login=1');
    await page.getByLabel('이메일',{exact:true}).fill(owner.email);
    await page.getByLabel('비밀번호',{exact:true}).fill(syntheticPassword);
    await page.getByRole('button',{name:'로그인',exact:true}).click();
    await expect(page.locator('.app')).toHaveClass(/theme-midnight/);
    await expectLedgerViews(page,atBackup);
  }finally{
    await page.unrouteAll({behavior:'ignoreErrors'});
    await app.close();
    store.close();
  }
});

test('a new ledger starts with every view empty',async({page})=>{
  const owner=await registerSyntheticAccount(page.request,'빈 가계부 사용자');
  await openLedger(page,owner.personalGroupId);
  await expectLedgerViews(page,emptyLedgerViews(month));
});
