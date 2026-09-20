import {beforeEach,expect,test,vi} from 'vitest';
const mock=vi.hoisted(()=>({batch:vi.fn()}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>true}}));
vi.mock('../src/native-model',()=>({completeNativeBatch:mock.batch}));
import {suggestMerchantCategories,tableCategoryDiagnostics} from '../src/local-model';
beforeEach(()=>vi.clearAllMocks());
test('deduplicates merchants in native batch then restores original row order',async()=>{
 mock.batch.mockResolvedValue(['{"category":"카페"}','{"category":"교통"}']);
 const result=await suggestMerchantCategories(['산책 커피숍','시내버스 운임','산책 커피숍']);
 expect(mock.batch.mock.calls[0][0].map((raw:string)=>JSON.parse(raw).merchant)).toEqual(['산책 커피숍','시내버스 운임']);
 expect(result).toEqual([{category:'카페'},{category:'교통'},{category:'카페'}]);
 expect(tableCategoryDiagnostics).toMatchObject({completed:true,uniqueMerchants:2});
});
test('invalid native category rejects the whole suggestion and unlocks next request',async()=>{
 mock.batch.mockResolvedValueOnce(['{"category":"카페"}','{"category":"허구"}']);
 await expect(suggestMerchantCategories(['first','second'])).rejects.toThrow();expect(tableCategoryDiagnostics.completed).toBe(false);
 mock.batch.mockResolvedValueOnce(['{"category":"기타"}']);
 expect(await suggestMerchantCategories(['next'])).toEqual([{category:'기타'}]);
});
test('late native results after abort cannot become completed suggestions',async()=>{
 const controller=new AbortController();mock.batch.mockImplementation(async()=>{controller.abort();return ['{"category":"기타"}'];});
 await expect(suggestMerchantCategories(['first'],undefined,controller.signal)).rejects.toThrow('중지');
 expect(tableCategoryDiagnostics.completed).toBe(false);
});
