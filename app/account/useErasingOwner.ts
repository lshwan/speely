import { useEffect, useEffectEvent, useState } from 'react';
import { erasingAccountOwner, watchAccountErasureHandoff } from './erasure-marker';

/** The account this device is erasing: resumed from the marker, or handed off while open. */
export function useErasingOwner(onHandOff: (ownerId: string) => void) {
  const [erasingOwner, setErasingOwner] = useState<string | null>(() => erasingAccountOwner());
  const handleHandOff = useEffectEvent(onHandOff);

  useEffect(
    () =>
      watchAccountErasureHandoff(ownerId => {
        handleHandOff(ownerId);
        setErasingOwner(ownerId);
      }),
    [],
  );

  return { erasingOwner, setErasingOwner };
}
