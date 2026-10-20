import {z} from 'zod';
import {categorySchema} from '../../domain/contracts';
import {seoulDate} from '../../domain/ledger';
import {jevModel,categoryRequestSchema} from '../../domain/jev-category';
import {tableCategoryPrompt} from '../../domain/extraction/table-category';
import {redactIdentifiers} from '../../domain/extraction/extraction';
import {Store} from '../store';
import {ApiError} from '../api-errors';

const answerSchema=z.object({
  model:z.literal(jevModel),
  answers:z.object({category:z.object({
    type:z.literal('choice'),
    choice:categorySchema,
    confidence:z.number().min(0).max(1),
    probabilities:z.record(categorySchema,z.number().min(0).max(1))
  })})
});

export class JevCategories {
  constructor(private store:Store,private request:typeof fetch=fetch){
    store.db.exec('CREATE TABLE IF NOT EXISTS category_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day))');
  }

  async classify(userId:string,input:unknown,stillAuthorized:()=>boolean){
    const {merchants}=categoryRequestSchema.parse(input),
      unique=[...new Set(merchants)];

    const key=process.env.TYPESAFE_API_KEY;
    if(!key)throw new ApiError(503,'Jev 분류 서버를 준비 중이에요. 직접 분류하거나 나중에 다시 시도하세요.');
    const day=seoulDate(new Date());

    this.store.atomic(()=>{
      const total=Number(this.store.db.prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage WHERE day=?').get(day)?.n);
      const own=Number(this.store.db.prepare('SELECT requests AS n FROM category_usage WHERE day=? AND user_id=?').get(day,userId)?.n??0);

      if(total+unique.length>10000||own+unique.length>500)
        throw new ApiError(429,'오늘의 자동 분류 한도에 도달했어요. 직접 분류하거나 내일 다시 시도하세요.');

      this.store.db.prepare('INSERT INTO category_usage VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET requests=requests+excluded.requests').run(userId,day,unique.length);
      this.store.db.prepare('DELETE FROM category_usage WHERE day<?').run(day);
    });

    const results=new Map<string,{category:z.infer<typeof categorySchema>;confidence:number}>();
    const signal=AbortSignal.timeout(20000);

    try{
      for(const merchant of unique){
        if(!stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
        signal.throwIfAborted();

        const response=await this.request('https://api.typesafe.ai/v1/systemone',{
          method:'POST',
          redirect:'error',
          signal,
          headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
          body:JSON.stringify({
            model:jevModel,
            state:{merchant:redactIdentifiers(merchant)},
            questions:{category:{
              type:'choice',
              instructions:tableCategoryPrompt.replace('JSON 하나만 출력하세요. /no_think','제시된 선택지 중 카테고리 하나를 선택하세요.'),
              criteria:Object.fromEntries(categorySchema.options.map(c=>[c,null]))
            }}
          })
        });

        if(!response.ok)throw new Error('upstream');
        const value=answerSchema.parse(await response.json()).answers.category;
        const sum=Object.values(value.probabilities).reduce((a,b)=>a+b,0);

        if(Math.abs(sum-1)>.02||value.probabilities[value.choice]<Math.max(...Object.values(value.probabilities))-.000001)
          throw new Error('invalid distribution');

        results.set(merchant,{category:value.choice,confidence:value.confidence});
      }

      if(!stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
      return {model:jevModel,categories:merchants.map(m=>results.get(m)!)};
    }catch(error){
      if(error instanceof ApiError)throw error;
      // Never expose upstream response bodies, merchant values or credentials.
      throw new ApiError(503,'Jev 분류를 완료하지 못했어요. 내역은 유지됩니다. 잠시 후 다시 시도하거나 직접 분류하세요.');
    }
  }
}
