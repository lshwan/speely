import {grammar,noYearGrammar} from '../shared/generated/extraction-grammar.json';
import {hasYearPrefix} from '../shared/extraction-year';
export const extractionOutputGrammar=(raw:string)=>hasYearPrefix(raw)?grammar:noYearGrammar;
