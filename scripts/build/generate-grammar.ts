import {getLlama} from 'node-llama-cpp';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../domain/extraction/extraction-grammar';

export async function writeExtractionGrammar(){
  const llama=await getLlama();

  try{
    const schema=await llama.createGrammarForJsonSchema(extractionGrammarSchema);
    await mkdir('domain/generated',{recursive:true});
    const path='domain/generated/extraction-grammar.json';
    const missingYear=await llama.createGrammarForJsonSchema(withoutDateSchema());
    const contents=JSON.stringify({grammar:compactGbnf(schema.grammar),noYearGrammar:compactGbnf(missingYear.grammar)})+'\n';
    let existing:string|undefined;

    try{
      existing=await readFile(path,'utf8');
    }catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    }

    // Avoid resetting a live browser model through HMR when the schema is unchanged.
    if(existing!==contents)await writeFile(path,contents);
  }finally{
    await llama.dispose();
  }
}
