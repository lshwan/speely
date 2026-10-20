import {jevModel} from '../../domain/jev-model';
import {redactIdentifiers} from '../../domain/extraction/extraction';
import {
  applySpanChoices,
  batchUnits,
  extractionReadRequestSchema,
  extractionState,
  findSpanChoices,
  holdsMultiplePayments,
  lineUnits,
  multiplePaymentsKey,
  multiplePaymentsQuestion,
  readPaymentUnit,
  sectionUnit,
  spanChoiceQuestions,
  splitSegments,
  unitQuestions,
  type ExtractedReview,
  type PaymentUnit,
  type Segment
} from '../../domain/extraction/jev-extraction';
import {columnQuestions,columnState,columnSuggestionRequestSchema,readColumnAnswers} from '../../domain/extraction/jev-table-mapping';
import type {TableMapping} from '../../domain/extraction/table-mapping';
import {ApiError} from '../api-errors';
import {JevUpstreamError,jevRequestTimeoutMs,type JevBudget,type JevClient} from '../model/jev-client';

const unavailableMessage='Jev 읽기 서버를 준비 중이에요. 원문은 유지됩니다. 직접 입력하거나 나중에 다시 시도하세요.';
const failedMessage='Jev로 내역을 읽지 못했어요. 원문은 유지됩니다. 잠시 후 다시 시도하거나 직접 입력하세요.';

type Section={text:string;segments:readonly Segment[]};

/** Line units batched into requests, or the refusal to show when one line is too long to ask about. */
function lineBatches(section:Section):{batches:PaymentUnit[][]}|{refusal:string}{
  const lines=lineUnits(section.text,section.segments);
  return 'refusal' in lines?lines:{batches:batchUnits(lines.units)};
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

async function chooseInsideSpans(options:{section:Section;rows:ExtractedReview[];budget:JevBudget;signal:AbortSignal}):Promise<ExtractedReview[]>{
  const {section,rows}=options;
  const choices=findSpanChoices(rows);
  if(!choices.length)return rows;

  const answers=await options.budget.ask({
    state:extractionState(section.text,section.segments),
    questions:spanChoiceQuestions(rows,choices)
  },options.signal);

  return applySpanChoices({text:section.text,rows,choices,answers});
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

  // One more request for choosing inside spans that hold several values; returned when unused.
  const budget=options.jev.reserve(options.userId,(single?1:0)+lineRequests+1),
    signal=AbortSignal.timeout(jevRequestTimeoutMs);

  try{
    let transactions:ExtractedReview[]|null=null;

    if(single){
      const answers=await budget.ask({
        state:extractionState(text,section.segments),
        questions:{[multiplePaymentsKey]:multiplePaymentsQuestion,...unitQuestions({text,segments:section.segments,unit:single,unitIndex:0})}
      },signal);

      if(!holdsMultiplePayments(answers)){
        const row=readPaymentUnit({text,segments:section.segments,unit:single,unitIndex:0,answers});
        transactions=row?[row]:[];
      }
    }

    if(!transactions){
      if('refusal' in lines)throw new ApiError(422,lines.refusal);
      transactions=await readLines({section,batches:lines.batches,budget,signal,stillAuthorized:options.stillAuthorized});
    }

    const chosen=await chooseInsideSpans({section,rows:transactions,budget,signal});
    if(!options.stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
    return {model:jevModel,transactions:chosen};
  }catch(error){
    if(error instanceof ApiError)throw error;
    // Never expose upstream bodies or source text.
    throw new ApiError(503,failedMessage);
  }finally{
    budget.returnUnused();
  }
}

/** Suggest merchant, amount and date columns from (redacted) header labels in one Jev request. */
export async function suggestTableColumns(options:{jev:JevClient;userId:string;input:unknown;stillAuthorized:()=>boolean}):Promise<{model:string;mapping:TableMapping|null}>{
  const headers=columnSuggestionRequestSchema.parse(options.input).headers.map(header=>redactIdentifiers(header));
  if(!options.jev.configured())throw new ApiError(503,'Jev 열 제안 서버를 준비 중이에요. 원문을 보고 열을 선택해 주세요.');
  const budget=options.jev.reserve(options.userId,1);

  try{
    const answers=await budget.ask({state:columnState(headers),questions:columnQuestions(headers)},AbortSignal.timeout(jevRequestTimeoutMs));
    if(!options.stillAuthorized())throw new ApiError(401,'로그인이 만료되었습니다.');
    return {model:jevModel,mapping:readMapping(headers,answers)};
  }catch(error){
    if(error instanceof ApiError)throw error;
    throw new ApiError(503,'Jev 열 제안을 완료하지 못했어요. 원문을 보고 열을 선택해 주세요.');
  }finally{
    budget.returnUnused();
  }
}

function readMapping(headers:readonly string[],answers:Parameters<typeof readColumnAnswers>[1]):TableMapping|null{
  try{
    return readColumnAnswers(headers,answers);
  }catch(error){
    if(error instanceof JevUpstreamError)throw error;
    // A repeated, empty or ambiguous column choice is refused, never repaired.
    throw new ApiError(422,'열 제안을 확인하지 못했어요. 원문을 보고 열을 선택해 주세요.');
  }
}
