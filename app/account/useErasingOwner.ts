import { useEffect, useState } from 'react';
import { erasingAccountOwner, watchAccountErasureHandoff } from './erasure-marker';

/** The account this device is erasing: resumed from the marker, or handed off while open. */
export function useErasingOwner() {
  const [erasingOwner, setErasingOwner] = useState<string | null>(() => erasingAccountOwner());

  useEffect(() => watchAccountErasureHandoff(setErasingOwner), []);

  return { erasingOwner, setErasingOwner };
}
