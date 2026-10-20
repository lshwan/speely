import {test,expect,type Page} from '@playwright/test';

/** One 소비 내역 row as listed; a refund carries a negative amount. */
export type ExpectedTransactionRow={merchant:string;amountWon:number;categoryLabel:string;isConfirmed:boolean};

/** One 분류 확인 row with the category its selector currently shows. */
export type ExpectedReviewRow={merchant:string;amountWon:number;categoryLabel:string};

/** One receipt line; `date` is the full ISO date the receipt prints as MM-DD. */
export type ExpectedReceiptRow={merchant:string;date:string;categoryLabel:string;amountWon:number};

export type ExpectedBar={label:string;amountWon:number};

export type ExpectedWidget=
  |{kind:'total';title:string;amountWon:number;recordCount:number;pendingCount:number}
  |{kind:'bars';title:string;bars:ReadonlyArray<ExpectedBar>}
  |{kind:'receipt';title:string;rows:ReadonlyArray<ExpectedReceiptRow>;totalWon:number}
  |{kind:'gauge';title:string;spentWon:number;budgetWon:number;percent:number}
  |{kind:'calendar';title:string;month:string;dayTotals:Readonly<Record<string,number>>};

/** Every view that depends on one ledger state, in the diary's widget order. */
export type ExpectedLedgerViews={
  transactions:ReadonlyArray<ExpectedTransactionRow>;
  review:ReadonlyArray<ExpectedReviewRow>;
  widgets:ReadonlyArray<ExpectedWidget>;
};

type DiaryWidgetSnapshot=
  |{kind:'total';title:string;amountWon:number;recordCount:number|string;pendingCount:number|string}
  |{kind:'bars';title:string;bars:ExpectedBar[]}
  |{kind:'receipt';title:string;rows:{merchant:string;detail:string;amountWon:number}[];totalWon:number}
  |{kind:'gauge';title:string;spentWon:number;budgetWon:number;percent:number}
  |{kind:'calendar';title:string;month:string;dayTotals:Record<string,number>};

type AppPage='dashboard'|'transactions'|'review'|'share'|'chat'|'settings';

const navigationNames:Record<AppPage,RegExp>={
  dashboard:/^나의 다이어리$/,
  transactions:/^소비 내역$/,
  review:/^분류 확인(?: ?\d+)?$/,
  share:/^함께 쓰기$/,
  chat:/^소비 이야기$/,
  settings:/^설정( 열기)?$/
};

const appPages:ReadonlyArray<AppPage>=['dashboard','transactions','review','share','chat','settings'];

/** The four ledger widgets of a new diary, all scoped to this Seoul month. */
export function defaultDiaryWidgets({month,totalWon,recordCount,pendingCount,bars,receipt,dayTotals}:{
  month:string;
  totalWon:number;
  recordCount:number;
  pendingCount:number;
  bars:ReadonlyArray<ExpectedBar>;
  receipt:ReadonlyArray<ExpectedReceiptRow>;
  dayTotals:Readonly<Record<string,number>>
}):ExpectedWidget[]{
  return [
    {kind:'total',title:'이번 달, 우리의 소비',amountWon:totalWon,recordCount,pendingCount},
    {kind:'calendar',title:'하루하루 쌓이는 기록',month,dayTotals},
    {kind:'bars',title:'어디에 썼을까?',bars},
    {kind:'receipt',title:'최근 소비 영수증',rows:receipt,totalWon}
  ];
}

export function emptyLedgerViews(month:string):ExpectedLedgerViews{
  return {
    transactions:[],
    review:[],
    widgets:defaultDiaryWidgets({month,totalWon:0,recordCount:0,pendingCount:0,bars:[],receipt:[],dayTotals:{}})
  };
}

async function currentAppPage(page:Page):Promise<AppPage>{
  const className=await page.locator('.app').getAttribute('class')??'';
  const current=appPages.find(name=>className.split(' ').includes(`page-${name}`));
  if(!current)throw new Error(`The app shell shows no known page: "${className}"`);
  return current;
}

async function openAppPage(page:Page,target:AppPage):Promise<void>{
  await page.getByRole('button',{name:navigationNames[target]}).filter({visible:true}).first().click();
  await expect(page.locator(`.app.page-${target}`)).toHaveCount(1);
}

/** Reads every ledger widget in diary order; notes and stickers hold no ledger data. */
function readDiaryWidgets(page:Page):Promise<DiaryWidgetSnapshot[]>{
  return page.evaluate(()=>{
    const won=(text:string|null|undefined)=>Number((text??'').replace(/[,원\s]/g,''));
    const articles=[...document.querySelectorAll<HTMLElement>('.diary-grid > article.widget')];

    return articles.flatMap((article):DiaryWidgetSnapshot[]=>{
      const kind=[...article.classList].find(name=>name.startsWith('widget-'))?.slice('widget-'.length);
      const title=article.querySelector('h2')?.textContent??'';

      switch(kind){
        case 'total':{
          const summary=article.querySelector('.muted')?.textContent??'';
          const counts=/^(\d+)건의 기록 · 분류 확인 (\d+)건$/.exec(summary);
          const isEmpty=summary==='첫 소비 기록을 기다리고 있어요';

          return [{
            kind,
            title,
            amountWon:won(article.querySelector('.big-money')?.textContent),
            recordCount:counts?Number(counts[1]):isEmpty?0:summary,
            pendingCount:counts?Number(counts[2]):isEmpty?0:summary
          }];
        }
        case 'bars':
          return [{kind,title,bars:[...article.querySelectorAll('.bar-label')].map(bar=>({
            label:bar.querySelector('span')?.textContent??'',
            amountWon:won(bar.querySelector('strong')?.textContent)
          }))}];
        case 'receipt':
          return [{
            kind,
            title,
            rows:[...article.querySelectorAll('.receipt-row')].map(row=>{
              const name=row.querySelector('span');

              return {
                merchant:name?.firstChild?.textContent??'',
                detail:name?.querySelector('small')?.textContent??'',
                amountWon:won(row.querySelector('strong')?.textContent)
              };
            }),
            totalWon:won(article.querySelector('.receipt-total strong')?.textContent)
          }];
        case 'gauge':{
          const [spent,budget]=(article.querySelector('.gauge p')?.textContent??'').split('/');

          return [{
            kind,
            title,
            spentWon:won(spent),
            budgetWon:won(budget),
            percent:Number((article.querySelector('.gauge-circle span')?.textContent??'').replace('%',''))
          }];
        }
        case 'calendar':{
          const heading=/^(\d{4})년 (\d{1,2})월/.exec(article.querySelector('.calendar-month')?.textContent??'');
          const month=heading?`${heading[1]}-${heading[2].padStart(2,'0')}`:'';

          const dayTotals=Object.fromEntries([...article.querySelectorAll('.calendar > div')].flatMap(day=>{
            const total=day.querySelector('small');
            if(!total)return [];
            return [[`${month}-${(day.querySelector('span')?.textContent??'').padStart(2,'0')}`,won(total.textContent)]];
          }));

          return [{kind,title,month,dayTotals}];
        }
        default:
          return [];
      }
    });
  });
}

/** The receipt and the bars promise an order: newest date first, largest amount first. */
function orderedForComparison(widgets:ReadonlyArray<DiaryWidgetSnapshot>){
  return widgets.map(widget=>{
    switch(widget.kind){
      case 'receipt':{
        const dates=widget.rows.map(row=>row.detail.slice(0,5));

        return {
          ...widget,
          rows:[...widget.rows].sort(compareJson),
          isNewestFirst:dates.every((date,index)=>index===0||dates[index-1]>=date)
        };
      }
      case 'bars':{
        const amounts=widget.bars.map(bar=>bar.amountWon);

        return {
          ...widget,
          bars:[...widget.bars].sort(compareJson),
          isLargestFirst:amounts.every((amount,index)=>index===0||amounts[index-1]>=amount)
        };
      }
      default:
        return widget;
    }
  });
}

function expectedForComparison(widgets:ReadonlyArray<ExpectedWidget>){
  return widgets.map(widget=>{
    switch(widget.kind){
      case 'receipt':
        return {
          ...widget,
          rows:widget.rows.map(row=>({merchant:row.merchant,detail:`${row.date.slice(5)} · ${row.categoryLabel}`,amountWon:row.amountWon})).sort(compareJson),
          isNewestFirst:true
        };
      case 'bars':
        return {...widget,bars:[...widget.bars].sort(compareJson),isLargestFirst:true};
      case 'total':
      case 'gauge':
      case 'calendar':
        return widget;
      default:{
        const unknownWidget:never=widget;
        throw new Error(`Unhandled widget expectation ${JSON.stringify(unknownWidget)}`);
      }
    }
  });
}

function compareJson(left:unknown,right:unknown):number{
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

/** The list order is server insertion order, which a batch import does not fix; rows are compared as a set. */
async function readTransactionList(page:Page,hasCategoryTags:boolean){
  const list=await page.evaluate(()=>{
    const won=(text:string|null|undefined)=>Number((text??'').replace(/[,원\s]/g,''));

    return {
      heading:document.querySelector('.panel-heading h2')?.textContent??'',
      rows:[...document.querySelectorAll('.transaction-list .transaction')].map(row=>{
        const tag=row.querySelector('.category-tag')?.textContent??'';

        return {
          merchant:row.querySelector('.transaction-detail strong')?.textContent??'',
          amountWon:won(row.querySelector('.transaction-amount')?.textContent),
          categoryLabel:tag.replace(/ · 확인 전$/,''),
          isConfirmed:!tag.endsWith(' · 확인 전')
        };
      })
    };
  });

  return {
    heading:list.heading,
    totalWon:list.rows.reduce((sum,row)=>sum+row.amountWon,0),
    rows:list.rows.map(row=>hasCategoryTags?row:{merchant:row.merchant,amountWon:row.amountWon}).sort(compareJson)
  };
}

function readReviewQueue(page:Page){
  return page.evaluate(()=>{
    const won=(text:string|null|undefined)=>Number((text??'').replace(/[,원\s]/g,''));
    const reviewButton=[...document.querySelectorAll('.sidebar nav button')].find(button=>button.textContent?.startsWith('분류 확인'));

    return {
      heading:document.querySelector('.panel-heading h2')?.textContent??'',
      badge:reviewButton?.querySelector('b')?.textContent??null,
      rows:[...document.querySelectorAll('.transaction-list .transaction')].map(row=>({
        merchant:row.querySelector('.transaction-detail strong')?.textContent??'',
        amountWon:won(row.querySelector('.transaction-amount')?.textContent),
        categoryLabel:row.querySelector<HTMLSelectElement>('select[aria-label$=" 분류"]')?.selectedOptions[0]?.textContent??''
      }))
    };
  });
}

/**
 * Asserts every view that depends on the ledger — the 분류 확인 badge and queue, the 소비 내역
 * rows and their total, and each ledger widget on 나의 다이어리 — then returns to the page it started on.
 */
export async function expectLedgerViews(page:Page,expected:ExpectedLedgerViews):Promise<void>{
  // The 700px layout hides the list's category tags, so a phone user never sees them.
  const hasCategoryTags=test.info().project.name!=='mobile';

  await test.step('every view of the ledger agrees',async()=>{
    const startingPage=await currentAppPage(page);

    await openAppPage(page,'dashboard');
    await expect.poll(async()=>orderedForComparison(await readDiaryWidgets(page)),{message:'나의 다이어리 widgets'}).toEqual(expectedForComparison(expected.widgets));

    await openAppPage(page,'transactions');

    await expect.poll(()=>readTransactionList(page,hasCategoryTags),{message:'소비 내역 rows and total'}).toEqual({
      heading:`모든 소비 ${expected.transactions.length}건`,
      totalWon:expected.transactions.reduce((sum,row)=>sum+row.amountWon,0),
      rows:expected.transactions.map(row=>hasCategoryTags?row:{merchant:row.merchant,amountWon:row.amountWon}).sort(compareJson)
    });

    await openAppPage(page,'review');

    await expect.poll(async()=>{
      const queue=await readReviewQueue(page);
      return {...queue,rows:[...queue.rows].sort(compareJson)};
    },{message:'분류 확인 badge and queue'}).toEqual({
      heading:`확인할 내역 ${expected.review.length}건`,
      badge:expected.review.length?String(expected.review.length):null,
      rows:[...expected.review].sort(compareJson)
    });

    await openAppPage(page,startingPage);
  });
}
