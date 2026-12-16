import type { Branding } from '@slayin/core';
import { useEffect, useState } from 'react';
import { useBranding } from './branding.ts';
import { getApi } from './env.ts';

/** Scorer and referee screens: show the joined event's look. No event joined: Birdline's own look. */
export function useEventBranding(eventId: string | null) {
  const [branding, setBranding] = useState<Branding | undefined>(undefined);
  useEffect(() => {
    if (!eventId) return;
    let live = true;
    getApi()
      .eventBranding(eventId)
      .then((b) => live && setBranding(b))
      .catch(() => {
        /* offline: keep the last look shown */
      });
    return () => {
      live = false;
    };
  }, [eventId]);
  useBranding(eventId ? branding : null);
}
