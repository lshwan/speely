import {test,expect} from '@playwright/test';
import {submitRegistration} from './helpers/registration';
for(const corrupt of [false,true])test(`stored native model output is checked before review (corrupt=${corrupt})`,async({page})=>{
 await page.goto('/');await page.getByLabel('이름',{exact:true}).fill('기기 결과 시험');await page.getByLabel('이메일',{exact:true}).fill(`stored-output-${crypto.randomUUID()}@example.test`);await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');await submitRegistration(page);
 await expect(page.getByRole('heading',{name:'우리의 소비 다이어리',exact:true})).toBeVisible();
 let writes=0;page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/transactions'))writes++;});
 await page.evaluate(async(corrupt)=>{
  const {default:React}=await import('/node_modules/.vite/deps/react.js' as string),{default:ReactDOM}=await import('/node_modules/.vite/deps/react-dom_client.js' as string),{ImportDialog}=await import('/src/ImportDialog.tsx' as string);
  const me=await(await fetch('/api/me')).json();const api=await import('/src/api.ts' as string);api.setCsrf(me.csrf);
  const raw='삼성 승인 5,000원 카페 2026-09-08 12:00';const row={issuer:'삼성',merchant:corrupt?'INVENTED':'카페',amount:corrupt?9000:5000,currency:'KRW',date:'2026-09-08',time:'12:00',kind:'purchase',installments:1,category:'카페',evidence:{issuer:'삼성',merchant:corrupt?'INVENTED':'카페',amount:corrupt?'9,000원':'5,000원',date:'2026-09-08',time:'12:00',kind:'승인'}};
  const container=document.createElement('div');document.body.append(container);const root=ReactDOM.createRoot(container);
  root.render(React.createElement(ImportDialog,{open:true,group:me.groups[0].id,userId:me.user.id,rows:[],members:[me.user],groupCategories:[],onClose:()=>root.unmount(),onDone:()=>root.unmount(),initialCapture:{id:crypto.randomUUID(),source:'sms',sourceId:'synthetic',receivedAt:Date.now(),raw,modelOutput:JSON.stringify({transactions:[row]})}}));
 },corrupt);
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('textbox',{name:'가맹점',exact:true})).toHaveValue(corrupt?'':'카페');
 await expect(dialog.getByRole('spinbutton',{name:'금액',exact:true})).toHaveValue(corrupt?'':'5000');expect(writes).toBe(0);
 if(!corrupt){await dialog.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();await expect(dialog).toHaveCount(0);expect(writes).toBe(1);const rows=await page.evaluate(async()=>{const me=await(await fetch('/api/me')).json();return (await fetch(`/api/groups/${me.groups[0].id}/transactions`)).json();});expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({merchant:'카페',amount:5000});}
});
