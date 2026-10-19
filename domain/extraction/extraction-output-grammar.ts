import {grammar,noYearGrammar} from '../generated/extraction-grammar.json';
import {hasYearPrefix} from './extraction-year';

export const extractionOutputGrammar=(raw:string)=>hasYearPrefix(raw)?grammar:noYearGrammar;
