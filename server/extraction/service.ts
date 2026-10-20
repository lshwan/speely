import {jevModel} from '../../domain/jev-model';
import {redactIdentifiers} from '../../domain/extraction/extraction';
import {
  batchUnits,
  extractionReadRequestSchema,
  extractionState,
  lineUnits,
  multiplePaymentsKey,
  multiplePaymentsQuestion,
  readPaymentUnit,
  sectionUnit,
  splitSegments,
  unitQuestions,
  type ExtractedReview,
  type PaymentUnit,
  type Segment
} from '../../domain/extraction/jev-extraction';
import {ApiError} from '../api-errors';
import {jevRequestTimeoutMs,type JevBudget,type JevClient} from '../model/jev-client';

const yesThreshold=.5;
const unavailableMessage='Jev 읽기 서버를 준비 중이에요. 원문은 유지됩니다. 직접 입력하거나 나중에 다시 시도하세요.';
const failedMessage='Jev로 내역을 읽지 못했어요. 원문은 유지됩니다. 잠시 후 다시 시도하거나 직접 입력하세요.';

type Section={text:string;segments:readonly Segment[]};

/** Line units for a section, or the refusal to show when one line is too long to ask about. */
function lineBatches(section:Section):{batches:PaymentUnit[][]}|{refusal:string}{
  try{
    return {batches:batchUnits(lineUnits(section.text,section.segments))};
  }catch(error){
    if(error instanceof Error)return {refusal:error.message};
    throw error;
  }
}

async function readLines(options:{section:Section;batches:readonly PaymentUnit[][];budget:JevBudget;signal:AbortSignal;stillAuthorized:()=>boolean}):Promise<ExtractedReview[]>{
  const rows:ExtractedReview[]=[];

  for(const batch of options.batches){
    if(!options.stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
    const {text,segments}=options.section;

    const answers=await options.budget.ask({
      state:extractionState(text,segments),
      questions:Object.assign({},...batch.map((unit,unitIndex)=>unitQuestions({text,segments,unit,unitIndex})))
    },options.signal);

    for(const [unitIndex,unit] of batch.entries()){
      const row=readPaymentUnit({text,segments,unit,unitIndex,answers});
      if(row)rows.push(row);
    }
  }

  return rows;
}

/** Read one section with Jev: one request when it is a single payment, otherwise its lines. Text is redacted again here before it leaves. */
export async function readExtraction(options:{jev:JevClient;userId:string;input:unknown;stillAuthorized:()=>boolean}):Promise<{model:string;transactions:ExtractedReview[]}>{
  const {text:received}=extractionReadRequestSchema.parse(options.input);
  if(!options.jev.configured())throw new ApiError(503,unavailableMessage);

  const text=redactIdentifiers(received),
    section={text,segments:splitSegments(text)},
    single=sectionUnit(section.segments),
    lines=lineBatches(section);

  if(!single&&'refusal' in lines)throw new ApiError(422,lines.refusal);
  const lineRequests='batches' in lines?lines.batches.length:0;

  const budget=options.jev.reserve(options.userId,(single?1:0)+lineRequests),
    signal=AbortSignal.timeout(jevRequestTimeoutMs);

  try{
    let transactions:ExtractedReview[]|null=null;

    if(single){
      const answers=await budget.ask({
        state:extractionState(text,section.segments),
        questions:{[multiplePaymentsKey]:multiplePaymentsQuestion,...unitQuestions({text,segments:section.segments,unit:single,unitIndex:0})}
      },signal);

      if(answers.noul(multiplePaymentsKey)<yesThreshold){
        const row=readPaymentUnit({text,segments:section.segments,unit:single,unitIndex:0,answers});
        transactions=row?[row]:[];
      }
    }

    if(!transactions){
      if('refusal' in lines)throw new ApiError(422,lines.refusal);
      transactions=await readLines({section,batches:lines.batches,budget,signal,stillAuthorized:options.stillAuthorized});
    }

    if(!options.stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
    return {model:jevModel,transactions};
  }catch(error){
    if(error instanceof ApiError)throw error;
    // Never expose upstream bodies or source text.
    throw new ApiError(503,failedMessage);
  }finally{
    budget.returnUnused();
  }
}
