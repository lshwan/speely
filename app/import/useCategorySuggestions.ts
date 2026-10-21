import { useState } from 'react';
import { createCategorySuggestions, type CategorySuggestions } from '../model/category-client';

/** One in-memory suggestion tracker for the life of the import dialog. */
export function useCategorySuggestions(): CategorySuggestions {
  const [suggestions] = useState(createCategorySuggestions);
  return suggestions;
}
