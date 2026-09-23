import {test,expect} from '@playwright/test';
import type {Dashboard} from '../../shared/contracts';
import {submitRegistration} from './helpers/registration';
test('real model adds and restyles a diary note without changing existing widgets',async({page})=>{
 test.skip(!process.env.SPEELY_SERVER_MODEL,'Requires a real server GGUF model.');test.setTimeout(300000);
 await page.goto('/');await page.getByLabel('이름',{exact:true}).fill('다이어리 꾸미기 시험');
 await page.getByLabel('이메일',{exact:true}).fill(`diary-note-${crypto.randomUUID()}@example.test`);
 await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');await submitRegistration(page);
 const me=await(await page.request.get('/api/me')).json(),group=me.groups[0].id;
 let submitted:Dashboard;
 const generate=async(prompt:string)=>{
  await page.getByRole('textbox',{name:'원하는 다이어리 디자인',exact:true}).fill(prompt);
  const response=page.waitForResponse(r=>r.url().endsWith('/design')&&r.request().method()==='POST',{timeout:120000});
  await page.getByRole('button',{name:'디자인 생성',exact:true}).click();
  const result=await response;submitted=result.request().postDataJSON().document;expect(result.status()).toBe(200);return (await result.json()).document;
 };
 const first=await generate('기존 요소는 모두 그대로 유지해. 글꼴을 손글씨(hand)로 바꿔 줘. 제목이 작은 약속, 내용이 이번 주는 집밥 두 번인 메모(note)를 하나 추가해. 메모는 반 칸(half), 색상 #FFF2CC, 기울기 3도로 해 줘.');
 expect(first.widgets.slice(0,5)).toEqual(submitted!.widgets);expect(first.font).toBe('hand');expect(first.widgets).toHaveLength(6);
 expect(first.widgets[5]).toMatchObject({kind:'note',title:'작은 약속',content:'이번 주는 집밥 두 번',width:'half',color:'#FFF2CC',rotation:3});
 await expect(page.locator('.widget').last()).toContainText('이번 주는 집밥 두 번');
 const next=await generate('작은 약속 메모의 색상만 #E8DFF5로, 기울기만 -3도로 바꿔 줘. 제목, 내용, 크기, 조회 조건, 다른 요소와 글꼴과 테마는 그대로 유지해.');
 expect(next).toEqual({...first,widgets:[...first.widgets.slice(0,5),{...first.widgets[5],color:'#E8DFF5',rotation:-3}]});
 await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();await page.getByRole('button',{name:'변경 저장',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('저장');await page.reload();
 await expect(page.locator('.diary-grid')).toHaveClass(/font-hand/);await expect(page.locator('.widget')).toHaveCount(6);
 await expect(page.locator('.widget').last()).toContainText('이번 주는 집밥 두 번');
 const saved=await(await page.request.get(`/api/groups/${group}/dashboards`)).json();expect(saved[0].document).toEqual(next);
 await page.screenshot({path:`reports/server-diary-decoration-${test.info().project.name}.png`,fullPage:true});
});
